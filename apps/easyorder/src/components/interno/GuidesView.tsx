"use client";

import { guideImagePath, INTERNO_GUIDES } from "@/lib/interno/guides";
import "./guides.css";

/**
 * Manual del equipo de Konnecttia: guías paso a paso para configurar clientes. Contenido fijo
 * (lib/interno/guides.ts); no llama a la API. Cada paso lleva su captura o, mientras falta, un
 * hueco que dice qué hay que capturar.
 */
export function GuidesView() {
  return (
    <main className="k-guides">
      <header>
        <h1 className="k-title">Guías del equipo</h1>
        <p className="k-muted">
          Pasos para configurar y enseñar EasyOrder a un cliente. Si algo no coincide con lo que ves
          en pantalla, avisa para corregir la guía.
        </p>
      </header>
      {INTERNO_GUIDES.map((guide) => (
        <article key={guide.id} className="k-card" aria-labelledby={`g-${guide.id}`}>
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
                    ) : (
                      <p className="k-guide-missing">Captura por añadir: {step.captura}</p>
                    )}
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
      ))}
    </main>
  );
}
