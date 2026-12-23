import type { LandingPageProps } from '../LandingPage'
import { choosePlan, PLAN_LINES, price, usePlans } from './plans'

export function PlanStairs(props: LandingPageProps) {
  const { plans, failed } = usePlans()

  return (
    <section id="start" className="esc-ui section plan-stairs" aria-labelledby="start-title">
      <h2 id="start-title">Grow when you’re ready.</h2>
      {failed ? (
        <div className="stairs-failed">
          <p role="alert">Prices didn’t load. Refresh to try again.</p>
          <button type="button" className="hero-action" onClick={() => choosePlan('free', props)}>
            {props.user ? 'Manage plan' : 'Start free'}
          </button>
        </div>
      ) : (
        <ol className="stairs">
          {plans?.map((plan) => (
            <li key={plan.tier} className={`is-${plan.tier}`}>
              <h3>{plan.name}</h3>
              <p className="stair-price">
                {price(plan)}
                <span>a {plan.interval}</span>
              </p>
              <p>{PLAN_LINES[plan.tier]}</p>
              <button type="button" onClick={() => choosePlan(plan.tier, props)}>
                {plan.tier !== 'free' ? `Choose ${plan.name}` : props.user ? 'Manage plan' : 'Start free'}
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
