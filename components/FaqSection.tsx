/**
 * FAQ list (U3). Home and giveaway rendered the same `<details>`
 * accordion; pricing renders the same questions as plain rows
 * (`.pricing-faq-row` inside a card). Both shapes are written once
 * here, as `variant`s — the section wrappers, eyebrows and headings
 * stay in each page, so every page keeps its own words, markup and
 * classes. Items are props, as `{q, a}` objects (home/giveaway) or
 * `[question, answer]` tuples (pricing).
 */
export interface FaqItem {
  q: string;
  a: string;
}

export type FaqItemInput = FaqItem | readonly [string, string];

function toItem(item: FaqItemInput): FaqItem {
  // `"q" in item` narrows the union (Array.isArray does not narrow a
  // readonly tuple out of it).
  return "q" in item ? item : { q: item[0], a: item[1] };
}

export default function FaqSection({
  items,
  variant = "accordion",
}: {
  items: readonly FaqItemInput[];
  /** "accordion": home/giveaway `<details>`; "rows": pricing h3+p rows. */
  variant?: "accordion" | "rows";
}) {
  const normalized = items.map(toItem);
  if (variant === "rows") {
    return (
      <div className="card discord-command-card">
        {normalized.map((item) => (
          <div className="pricing-faq-row" key={item.q}>
            <h3>{item.q}</h3>
            <p>{item.a}</p>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="faq home-faq">
      {normalized.map((item) => (
        <details key={item.q}>
          <summary>{item.q}</summary>
          <p>{item.a}</p>
        </details>
      ))}
    </div>
  );
}
