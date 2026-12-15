import type { NextAuthOptions } from 'next-auth'
import { getServerSession } from 'next-auth'

export const authOptions: NextAuthOptions = {
  providers: [],
  callbacks: {
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub ?? ''
        session.user.role = (token.role as string) ?? 'member'
      }
      return session
    },
  },
}

export async function requireSession() {
  const session = await getServerSession(authOptions)
  if (!session) {
    throw new Error('Unauthorized')
  }
  return session
}
