import type { ReactNode } from 'react'
import { ISSUES_URL, SITE } from './site'
import './landing/landing.css'
import './account/account.css'

export type PolicyRoute = '/terms' | '/privacy' | '/refunds' | '/contact'
export const POLICY_ROUTES: PolicyRoute[] = ['/terms', '/privacy', '/refunds', '/contact']

const seller = SITE.business ?? 'Esc'
const Contact = () =>
  SITE.email ? <a href={`mailto:${SITE.email}`}>{SITE.email}</a> : <a href="/contact">our contact page</a>

const PAGES: Record<PolicyRoute, { title: string; parts: [string, ReactNode][] }> = {
  '/terms': {
    title: 'Terms.',
    parts: [
      ['Who we are', <>Esc is sold by {seller}. By making an account or paying, you agree to these terms.</>],
      ['Your plan', 'One payment covers 30 days. It doesn’t renew by itself, and we never charge you again without you paying.'],
      ['Paying early', 'Pay for the same plan before it ends and the 30 days are added on. Choosing a different plan starts a new 30 days right away.'],
      ['When a plan ends', 'You go back to Free. Your maps stay on your computer.'],
      ['Fair use', 'Keep your account and key to yourself. Don’t try to break the service or get around its limits. We may close accounts that do.'],
      ['What to expect', 'Esc reads code and can miss things. Check important changes yourself. The program is under the MIT license and comes without a warranty.'],
      ['Questions', <>Write to <Contact />.</>],
    ],
  },
  '/privacy': {
    title: 'Privacy.',
    parts: [
      ['Your code', 'It stays on your computer. We never receive your code, file names or project names.'],
      ['What we keep', 'Your name, email, a scrambled password, your sign-ins, your plan and payments, and which Esc commands you ran and how often.'],
      ['Why', 'To sign you in, run your plan, count your actions and help you. We don’t sell it or show ads.'],
      ['Who helps us', 'Vercel and Render run the website, Neon stores accounts, Razorpay takes payments, and Google serves some fonts and delivers our emails. They may see your IP address. We never see your card or bank details.'],
      ['On your device', 'One sign-in entry that is cleared when the tab closes, and one cookie that keeps others from locking you out.'],
      ['Your choices', <>Ask for a copy of your data, a correction, or to have your account deleted: <Contact />. We keep payment records without your name or email.</>],
    ],
  },
  '/refunds': {
    title: 'Refunds.',
    parts: [
      ['Within 7 days', 'Ask within 7 days of your first payment and you get all of it back.'],
      ['How to ask', <>Write to <Contact /> from your account’s email address. Tell us the day you paid.</>],
      ['How you get it', 'The money goes back the way you paid, through Razorpay. The paid plan then ends.'],
      ['Canceling', 'There is nothing to cancel. Plans don’t renew by themselves.'],
      ['Paid but no plan?', 'Tell us. We’ll turn the plan on or give the money back.'],
      ['Delivery', 'Nothing is shipped. Your plan starts when Razorpay confirms the payment, usually within minutes.'],
    ],
  },
  '/contact': {
    title: 'Contact.',
    parts: [
      ...(SITE.email ? ([['Email', <Contact />]] as [string, ReactNode][]) : []),
      ...(SITE.business ? ([['Business', [SITE.business, SITE.address].filter(Boolean).join(', ')]] as [string, ReactNode][]) : []),
      ['Found a bug?', <><a href={ISSUES_URL}>Report it on GitHub</a>. Everyone can read it, so leave out private details.</>],
    ],
  },
}

export function PolicyPage({ route }: { route: PolicyRoute }) {
  const { title, parts } = PAGES[route]
  return (
    <div className="esc-ui acct policy">
      <h1>{title}</h1>
      <div className="policy-parts">
        {parts.map(([heading, body]) => (
          <section key={heading}>
            <h2>{heading}</h2>
            <p>{body}</p>
          </section>
        ))}
      </div>
    </div>
  )
}
