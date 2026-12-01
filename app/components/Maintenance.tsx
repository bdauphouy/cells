import Image from "next/image";
import { SITE_NAME } from "@/lib/site";

// Shown in place of the spiral while MAINTENANCE_MODE is on (see app/page.tsx).
// Deliberately plain: no WebGL, no video, nothing that depends on the library.
export default function Maintenance() {
  return (
    <main
      data-hero
      className="fixed inset-0 flex flex-col items-center justify-center gap-8 bg-brand px-6 text-center text-white"
    >
      <h1>
        <Image
          src="/logo.svg"
          alt={`${SITE_NAME} — Celeste Cuestas, video editor`}
          width={140}
          height={91}
          className="h-16 w-auto sm:h-20"
          priority
        />
      </h1>
      <div className="grid max-w-md gap-3">
        <p className="text-xl font-medium tracking-tight sm:text-2xl">
          Back very soon
        </p>
        <p className="text-sm leading-relaxed text-white/60 sm:text-base">
          The reels are moving to a new home. The site will be back in a short
          while — thanks for your patience.
        </p>
      </div>
    </main>
  );
}
