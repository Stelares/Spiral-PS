/**
 * Shared renderer for the translated legal pages (/privacy, /terms).
 * The dictionaries carry each section as { heading, paras, items,
 * leaded }: paras are plain strings or objects with one inline
 * element (a mailto link, or the two <code> spans in Terms §2);
 * items are plain bullets; leaded are bullets with a bold lead-in.
 * No copy lives here — every string comes from the dictionary.
 */

export type LegalPara =
  | string
  | { pre: string; link: string; post: string }
  | { pre: string; code: string; mid: string; code2: string; post: string }
  | { pre: string; link: string; mid: string; link2: string; post: string };

export interface LegalSection {
  heading: string;
  paras: LegalPara[];
  items: string[];
  leaded: { lead: string; text: string }[];
}

function LegalParaView({ para }: { para: LegalPara }) {
  if (typeof para === "string") return <p>{para}</p>;
  if ("code" in para) {
    return (
      <p>
        {para.pre}
        <code>{para.code}</code>
        {para.mid}
        <code>{para.code2}</code>
        {para.post}
      </p>
    );
  }
  if ("link2" in para) {
    return (
      <p>
        {para.pre}
        <a href={`mailto:${para.link}`}>{para.link}</a>
        {para.mid}
        <a href={`mailto:${para.link2}`}>{para.link2}</a>
        {para.post}
      </p>
    );
  }
  return (
    <p>
      {para.pre}
      <a href={`mailto:${para.link}`}>{para.link}</a>
      {para.post}
    </p>
  );
}

export default function LegalSections({ sections }: { sections: LegalSection[] }) {
  return (
    <>
      {sections.map((section) => (
        <div key={section.heading}>
          <h2>{section.heading}</h2>
          {section.paras.map((para, i) => (
            <LegalParaView key={i} para={para} />
          ))}
          {section.items.length > 0 ? (
            <ul>
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          {section.leaded.length > 0 ? (
            <ul>
              {section.leaded.map((item) => (
                <li key={item.lead}>
                  <strong>{item.lead}</strong> {item.text}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </>
  );
}
