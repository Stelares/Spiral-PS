/** RFC 9116 security contact for researchers. */
export function GET() {
  const body = [
    "Contact: mailto:privacy@spiralid.com",
    "Expires: 2027-12-15T00:00:00.000Z",
    "Preferred-Languages: en, pt",
    "Canonical: https://www.spiralid.com/.well-known/security.txt",
    "Policy: https://www.spiralid.com/trust",
    "",
  ].join("\n");
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
