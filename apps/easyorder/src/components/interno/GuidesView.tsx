"use client";

import Link from "next/link";
import { GUIDE_INDEX, type Guide, guideImagePath, INTERNO_LINKS } from "@/lib/interno/guides";
import "./guides.css";

/**
 * Manual del equipo de Konnecttia: guías paso a paso para configurar clientes. Contenido fijo
 * (lib/interno/guides.ts); no llama a la API. Cada paso lleva su captura o, mientras falta, un
 * hueco que dice qué hay que capturar.
 */
/** Índice del manual: enlaces y guías. */
export function GuidesIndex() {
  return (
    <main className="k-guides">
      <header>
        <h1 className="k-title">Guías del equipo</h1>
        <p className="k-muted">
          Pasos para configurar y enseñar EasyOrder a un cliente, y los enlaces de trabajo. Si algo
          no coincide con lo que ves en pantalla, avisa para corregir la guía.
        </p>
      </header>
      <ul className="k-guide-index">
        {GUIDE_INDEX.map((entry) => (
          <li key={entry.id} className="k-card">
            <h2 className="k-h2">
              <Link href={`/interno/guias/${entry.id}`}>{entry.titulo}</Link>
            </h2>
            <p>{entry.resumen}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}

/** Enlaces de trabajo del equipo (producción, staging y servicios). */
export function LinksView() {
  return (
    <main className="k-guides">
      <p>
        <Link href="/interno/guias">← Todas las guías</Link>
      </p>
      <header>
        <h1 className="k-title">Enlaces</h1>
        <p className="k-muted">
          Accesos directos del equipo. Por seguridad no incluyen identificadores de proyecto: entra
          en tu proyecto desde la portada de cada servicio.
        </p>
      </header>
      {INTERNO_LINKS.map((group) => (
        <section key={group.id} className="k-card" aria-labelledby={`l-${group.id}`}>
          <h2 id={`l-${group.id}`} className="k-h2">
            {group.titulo}
          </h2>
          <ul>
            {group.enlaces.map((item) => (
              <li key={item.url}>
                <a href={item.url} target="_blank" rel="noopener noreferrer">
                  {item.titulo}
                </a>
                {item.nota ? <span className="k-muted"> — {item.nota}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}

/** Una guía paso a paso. Contenido fijo (lib/interno/guides.ts); no llama a la API. */
export function GuideView({ guide }: { readonly guide: Guide }) {
  return (
    <main className="k-guides">
      <p>
        <Link href="/interno/guias">← Todas las guías</Link>
      </p>
      <article className="k-card" aria-labelledby={`g-${guide.id}`}>
        <h2 id={`g-${guide.id}`} className="k-h2">
          {guide.titulo}
        </h2>
        <p>{guide.resumen}</p>
        <p className="k-guide-meta">Actualizada el {guide.actualizada}</p>

        <div className="k-guide-cols">
          <section aria-label="Para qué sirve">
            <h3 className="k-h3">Para qué sirve</h3>
            <ul>
              {guide.sirvePara.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
          <section aria-label="Qué no hace">
            <h3 className="k-h3">Qué no hace</h3>
            <ul>
              {guide.noHace.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        </div>

        {guide.partes.map((part) => (
          <section key={part.id} className="k-guide-part" aria-labelledby={`p-${part.id}`}>
            <h3 id={`p-${part.id}`} className="k-h3">
              {part.titulo}
            </h3>
            <p className="k-muted">{part.cuando}</p>
            <ol className="k-guide-steps">
              {part.pasos.map((step) => (
                <li key={step.titulo} className="k-guide-step">
                  <h4>{step.titulo}</h4>
                  <p>{step.texto}</p>
                  {step.detalles ? (
                    <ul>
                      {step.detalles.map((detail) => (
                        <li key={detail}>{detail}</li>
                      ))}
                    </ul>
                  ) : null}
                  {step.aviso ? <p className="k-guide-warn">{step.aviso}</p> : null}
                  {step.imagen ? (
                    <figure className="k-guide-shot">
                      {/* biome-ignore lint/performance/noImgElement: capturas estáticas del manual */}
                      <img
                        src={guideImagePath(step.imagen.archivo)}
                        alt={step.imagen.alt}
                        loading="lazy"
                      />
                    </figure>
                  ) : step.captura ? (
                    <p className="k-guide-missing">Captura por añadir: {step.captura}</p>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
        ))}

        <section aria-label="Problemas frecuentes">
          <h3 className="k-h3">Problemas frecuentes</h3>
          <dl>
            {guide.problemas.map((problem) => (
              <div key={problem.sintoma}>
                <dt>
                  <strong>{problem.sintoma}</strong>
                </dt>
                <dd>{problem.causa}</dd>
              </div>
            ))}
          </dl>
        </section>
      </article>
    </main>
  );
}
