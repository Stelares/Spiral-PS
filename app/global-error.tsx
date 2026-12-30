"use client";

import ErrorScreen from "@/components/ErrorScreen";
import "./globals.css";
import "./globals-part2.css";

/** Replaces the root layout when the layout itself fails, so it brings
 *  its own document and styles. */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html>
      <head>
        <title>Spiral ID</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body>
        <main id="main">
          <ErrorScreen retry={retry} />
        </main>
      </body>
    </html>
  );
}
