import { NextResponse } from 'next/server'
import { absoluteUrlFromEnv } from '@/lib/app-url'
import { db } from '@/lib/db'
import { createOrder, markOrderPaid, sweepAbandonedOrders, failOrder } from '@/lib/services/orders'
import { getProvider } from '@/lib/payments'
import { getSessionUser } from '@/lib/auth'
import { hashPassword } from '@/lib/password'
import { createSession } from '@/lib/auth'
import { createVerificationToken, sendVerificationEmail, isVerificationEnforced } from '@/lib/verification'
import { z } from 'zod'

const checkoutSchema = z.object({
  items: z.array(z.object({
    productId: z.string(),
    variantId: z.string().nullable().optional(),
    quantity: z.number().int().min(1)
  })).min(1),
  email: z.string().email(),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  address1: z.string().min(1),
  address2: z.string().optional(),
  city: z.string().min(1),
  state: z.string().optional(),
  postalCode: z.string().min(1),
  country: z.string().min(1),
  phone: z.string().optional(),
  shippingMethodId: z.string().min(1),
  paymentProvider: z.enum(['stripe', 'paypal', 'paypal_standard', 'cod', 'crypto_coinbase', 'crypto_nowpayments', 'crypto_manual']).optional(),
  discountCode: z.string().optional(),
  notes: z.string().optional(),
  createAccount: z.boolean().optional(),
  password: z.string().optional(),
  guestId: z.string().regex(/^g_[a-z0-9]{6,40}$/i).optional().nullable()
})

export async function POST(req) {
  try {
    const body = await req.json()
    const parsed = checkoutSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: parsed.error.issues },
        { status: 400 }
      )
    }

    const data = parsed.data
    const sessionUser = await getSessionUser()
    let userId = sessionUser?.id || null

    // Optionally create account
    if (data.createAccount && !userId && data.password && data.password.length >= 8) {
      const existing = await db.user.findUnique({ where: { email: data.email.toLowerCase().trim() } })
      if (!existing) {
        // Anti-bot: when email verification is enforced the new account starts
        // unverified and gets a confirmation link; the order itself continues
        // normally (confirmation email still arrives).
        const enforcement = await isVerificationEnforced()
        const newUser = await db.user.create({
          data: {
            email: data.email.toLowerCase().trim(),
            passwordHash: hashPassword(data.password),
            name: `${data.firstName} ${data.lastName}`,
            role: 'CUSTOMER',
            emailVerified: enforcement.enforced ? null : new Date(),
            profile: { create: { firstName: data.firstName, lastName: data.lastName } }
          }
        })
        if (enforcement.enforced) {
          const { token } = await createVerificationToken(newUser.id)
          if (token) {
            await sendVerificationEmail(newUser, token).catch(() => {})
          }
        } else {
          await createSession(newUser)
        }
        userId = newUser.id
      }
    }

    const shippingAddress = {
      firstName: data.firstName,
      lastName: data.lastName,
      address1: data.address1,
      address2: data.address2 || null,
      city: data.city,
      state: data.state || null,
      postalCode: data.postalCode,
      country: data.country,
      phone: data.phone || null
    }

    // Free the stock held by abandoned online checkouts before checking availability
    await sweepAbandonedOrders().catch(() => {})

    const provider = data.paymentProvider || 'cod'
    const order = await createOrder({
      items: data.items,
      discountCode: data.discountCode,
      shippingMethodId: data.shippingMethodId,
      customer: { email: data.email, userId },
      shippingAddress,
      paymentProvider: provider,
      notes: data.notes?.slice(0, 2000) || null,
      referralCode: req.cookies?.get?.('sf_ref')?.value || null,
      cartRef: { guestId: data.guestId || null }
    })

    // For COD, the order is placed now but paid on delivery. There is no
    // payment webhook for COD, so the confirmation email must go out here —
    // otherwise COD customers never receive any email at all.
    if (provider === 'cod') {
      await db.order.update({
        where: { id: order.id },
        data: { status: 'PENDING', paymentStatus: 'UNPAID' }
      })
      // Confirmation email (best-effort — never blocks the order)
      try {
        const { sendOrderConfirmation } = await import('@/lib/email')
        await sendOrderConfirmation(order)
      } catch (e) {
        console.error('COD confirmation email failed:', e.message)
      }
      return NextResponse.json({
        orderId: order.id,
        orderNumber: order.orderNumber,
        provider: 'cod'
      })
    }

    const base = absoluteUrlFromEnv()
    const successUrl = (prov) => `${base}/checkout/success?order=${order.id}&provider=${prov}`

    // Stripe: hosted Checkout (card, wallets, 3-D Secure). The customer pays on
    // Stripe and returns to the success page, which confirms it server-side;
    // the webhook (/api/payments/webhook/stripe) is the safety net.
    if (provider === 'stripe') {
      try {
        const stripe: any = getProvider('stripe')
        const session = await stripe.createCheckoutSession({
          amount: order.total,
          currency: order.currency,
          orderId: order.id,
          orderNumber: order.orderNumber,
          email: order.email,
          successUrl: successUrl('stripe'),
          cancelUrl: `${base}/checkout`
        })
        await db.order.update({
          where: { id: order.id },
          data: { paymentRef: session.id, paymentProvider: 'stripe' }
        })
        return NextResponse.json({
          orderId: order.id,
          orderNumber: order.orderNumber,
          provider: 'stripe',
          redirect: session.url
        })
      } catch (e) {
        await failOrder(order.id)
        return NextResponse.json({ error: e.message || 'Stripe error' }, { status: 400 })
      }
    }

    // For PayPal, create PayPal order and return approval URL
    if (provider === 'paypal') {
      try {
        const paypal: any = getProvider('paypal')
        const result = await paypal.createPaymentIntent({
          amount: order.total,
          currency: order.currency,
          description: `Order ${order.orderNumber}`,
          orderId: order.id,
          returnUrl: successUrl('paypal'),
          cancelUrl: `${base}/checkout`
        })
        await db.order.update({
          where: { id: order.id },
          data: { paymentRef: result.id, paymentProvider: 'paypal' }
        })
        const approveLink = result.links?.find(l => l.rel === 'approve')
        if (!approveLink) {
          return NextResponse.json({ error: 'PayPal approval link missing' }, { status: 500 })
        }
        // Append our orderId so the return URL can look it up
        const url = new URL(approveLink.href)
        url.searchParams.set('shopflarOrderId', order.id)
        return NextResponse.json({
          orderId: order.id,
          orderNumber: order.orderNumber,
          provider: 'paypal',
          redirect: url.toString()
        })
      } catch (e) {
        await failOrder(order.id)
        return NextResponse.json({ error: e.message || 'PayPal error' }, { status: 400 })
      }
    }

    // For PayPal Standard (personal account, IPN-only), redirect to PayPal's
    // hosted checkout page. The user pays on paypal.com, then PayPal sends an
    // IPN to /api/payments/webhook/paypal/ipn which verifies the payment.
    if (provider === 'paypal_standard') {
      try {
        const paypal = getProvider('paypal_standard')
        const result = await paypal.createPaymentIntent({
          amount: order.total,
          currency: order.currency,
          description: `Order ${order.orderNumber}`,
          orderId: order.id
        })
        await db.order.update({
          where: { id: order.id },
          data: { paymentRef: result.id, paymentProvider: 'paypal_standard' }
        })
        return NextResponse.json({
          orderId: order.id,
          orderNumber: order.orderNumber,
          provider: 'paypal_standard',
          redirect: result.redirect
        })
      } catch (e) {
        await failOrder(order.id)
        return NextResponse.json({ error: e.message || 'PayPal error' }, { status: 400 })
      }
    }

    // Crypto: hosted checkout (Coinbase Commerce / NOWPayments) or manual wallet page
    if (provider.startsWith('crypto_')) {
      try {
        const crypto = await import('@/lib/payments/crypto')
        const { getAppUrl } = await import('@/lib/settings')
        const base = await getAppUrl()
        const common = {
          amount: order.total, currency: order.currency, orderId: order.id, orderNumber: order.orderNumber,
        }
        let redirect, ref
        if (provider === 'crypto_coinbase') {
          const r = await crypto.createCoinbaseCharge({ ...common, redirectUrl: `${base}/checkout/success?order=${order.id}`, cancelUrl: `${base}/checkout` })
          redirect = r.url; ref = r.id
        } else if (provider === 'crypto_nowpayments') {
          const r = await crypto.createNowInvoice({ ...common, ipnUrl: `${base}/api/payments/webhook/nowpayments`, successUrl: `${base}/checkout/success?order=${order.id}`, cancelUrl: `${base}/checkout` })
          redirect = r.url; ref = r.id
        } else {
          if (!(await crypto.manualCryptoConfig())) throw new Error('Crypto wallet payments are not set up')
          redirect = `${base}/checkout/crypto?order=${order.id}`; ref = `crypto_manual_${order.id}`
        }
        await db.order.update({ where: { id: order.id }, data: { paymentRef: ref, paymentProvider: provider } })
        return NextResponse.json({ orderId: order.id, orderNumber: order.orderNumber, provider, redirect })
      } catch (e) {
        await failOrder(order.id)
        return NextResponse.json({ error: e.message || 'Crypto payment error' }, { status: 400 })
      }
    }

    return NextResponse.json({ orderId: order.id, orderNumber: order.orderNumber })
  } catch (e) {
    console.error('Checkout error:', e)
    return NextResponse.json(
      { error: e.message || 'Checkout failed. Please try again.' },
      { status: 400 }
    )
  }
}
