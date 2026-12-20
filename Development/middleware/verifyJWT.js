import supabase from '../lib/supabase.js'

const verifyJWT = async (req, res, next) => {
  const token = req.headers['authorization']?.split(' ')[1]

  if (!token) {
    return res.status(401).json({ error: 'Access token required' })
  }

  let user
  try {
    const { data, error } = await supabase.auth.getUser(token)

    if (error) {
      // Supabase answered and rejected the token: expired or invalid
      if ([400, 401, 403].includes(error.status)) {
        return res.status(401).json({ error: 'Invalid or expired token' })
      }
      // No real answer from Supabase (network problem): don't claim the token is bad
      console.error('Auth service error:', error.message)
      return res.status(503).json({ error: 'Auth service unavailable' })
    }

    user = data?.user
  } catch (err) {
    console.error('JWT verify error:', err.message)
    return res.status(503).json({ error: 'Auth service unavailable' })
  }

  if (!user) {
    return res.status(401).json({ error: 'Invalid or expired token' })
  }

  req.user = {
    id:    user.id,
    sub:   user.id,
    email: user.email,
    role:  user.role
  }

  next()
}

export default verifyJWT