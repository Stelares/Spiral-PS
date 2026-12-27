"use client";

import { useState } from "react";
import Link from "next/link";
import type { PlanId } from "@/lib/plans";
import { GuildStepDialog } from "./checkout-step";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

export type PricingPlanView = {
  name: string;
  price: string;
  period: string;
  tagline: string;
  features: readonly string[];
  cta: string;
  href: string;
  primary: boolean;
  planId?: string;
};

/**
 * Pricing grid (client): the paid-plan CTAs open ONE shared
 * guild-step dialog. The step used to be rendered inline once per
 * paid card, so opening Community + Campaign + Platform showed the
 * same step three times side by side, each clipped by its narrow
 * card column. The dialog now lives once, at the end of the grid,
 * as a centered viewport overlay.
 */
export default function PricingGrid({ plans, dict = en }: { plans: readonly PricingPlanView[]; dict?: Dictionary }) {
  const [activePlan, setActivePlan] = useState<PricingPlanView | null>(null);

  return (
    <>
      <div className="pricing-grid">
        {plans.map((plan) => (
          <section
            className={plan.primary ? "card pricing-card pricing-card-featured" : "card pricing-card"}
            key={plan.name}
          >
            {plan.primary ? <span className="pricing-badge">{dict.pricing.featuredBadge}</span> : null}
            <h2 className="pricing-name">{plan.name}</h2>
            <p className="pricing-price">
              {plan.price} <span>{plan.period}</span>
            </p>
            <p className="pricing-tagline">{plan.tagline}</p>
            <ul className="pricing-features">
              {plan.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
            {plan.planId && !plan.href.startsWith("mailto:") ? (
              <button
                className={plan.primary ? "btn btn-primary pricing-cta" : "btn btn-outline pricing-cta"}
                type="button"
                onClick={() => setActivePlan(plan)}
              >
                {plan.cta}
              </button>
            ) : plan.href.startsWith("/") ? (
              <Link className={plan.primary ? "btn btn-primary pricing-cta" : "btn btn-outline pricing-cta"} href={plan.href}>
                {plan.cta}
              </Link>
            ) : (
              <a className={plan.primary ? "btn btn-primary pricing-cta" : "btn btn-outline pricing-cta"} href={plan.href}>
                {plan.cta}
              </a>
            )}
          </section>
        ))}
      </div>
      {activePlan?.planId ? (
        <GuildStepDialog
          plan={activePlan.planId as Exclude<PlanId, "free">}
          planName={activePlan.name}
          planPrice={activePlan.price}
          planPeriod={activePlan.period}
          href={activePlan.href}
          primary={activePlan.primary}
          dict={dict}
          onClose={() => setActivePlan(null)}
        />
      ) : null}
    </>
  );
}
