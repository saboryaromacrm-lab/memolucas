import type { ReactNode } from "react";

/** Botón redondo de los menús del lector (toma los colores del tema). */
export function BotonLector({ titulo, onClick, children, activo, chico }: { titulo: string; onClick: () => void; children: ReactNode; activo?: boolean; chico?: boolean }) {
  return (
    <button
      type="button"
      title={titulo}
      aria-label={titulo}
      aria-pressed={activo}
      onClick={onClick}
      className={`grid shrink-0 place-items-center rounded-full hover:bg-black/5 ${chico ? "size-9" : "size-11"}`}
    >
      {children}
    </button>
  );
}
