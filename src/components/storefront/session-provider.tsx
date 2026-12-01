'use client'

import { useEffect, useState } from 'react'
import { createBrowserClient } from '@supabase/supabase-js'

// Lightweight session provider — reads a /api/me endpoint
export function SessionProvider({ children }) {
  return children
}

import { useCart } from '@/lib/cart-store'

export function useSession() {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const initGuestId = useCart(s => s.initGuestId)

  useEffect(() => {
    let mounted = true
    initGuestId()
    // Referral links (?ref=CODE) — remembered for 30 days, applied server-side at checkout
    try {
      const ref = new URLSearchParams(window.location.search).get('ref')
      if (ref && /^[A-Za-z0-9]{3,32}$/.test(ref)) document.cookie = `sf_ref=${ref.toUpperCase()}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`
    } catch {}
    fetch('/api/auth/me')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (!mounted) return
        if (d?.user) setUser(d.user)
        setLoading(false)
      })
      .catch(() => mounted && setLoading(false))
    return () => { mounted = false }
  }, [])

  return { user, loading, setUser }
}
