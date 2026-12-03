import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDE_INDEX, guideImagePath, INTERNO_GUIDES, INTERNO_LINKS } from "./guides";

describe("guías del equipo en /interno", () => {
  it("los ids de guía y de parte son únicos", () => {
    const ids = INTERNO_GUIDES.map((guide) => guide.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const guide of INTERNO_GUIDES) {
      const parts = guide.partes.map((part) => part.id);
      expect(new Set(parts).size, guide.id).toBe(parts.length);
    }
  });

  it("cada guía explica para qué sirve, qué no hace y tiene pasos con texto", () => {
    for (const guide of INTERNO_GUIDES) {
      expect(guide.sirvePara.length, guide.id).toBeGreaterThan(0);
      expect(guide.noHace.length, guide.id).toBeGreaterThan(0);
      expect(guide.problemas.length, guide.id).toBeGreaterThan(0);
      for (const part of guide.partes) {
        expect(part.pasos.length, part.id).toBeGreaterThan(0);
        for (const step of part.pasos) {
          expect(step.titulo.trim(), part.id).not.toBe("");
          expect(step.texto.trim(), step.titulo).not.toBe("");
        }
      }
    }
  });

  it("los títulos de los pasos no se repiten dentro de una guía (se usan de clave)", () => {
    for (const guide of INTERNO_GUIDES) {
      const titles = guide.partes.flatMap((part) => part.pasos.map((step) => step.titulo));
      expect(new Set(titles).size, guide.id).toBe(titles.length);
    }
  });

  it("las capturas indicadas existen en public/interno-guias y no salen de esa carpeta", () => {
    for (const guide of INTERNO_GUIDES) {
      for (const part of guide.partes) {
        for (const step of part.pasos) {
          if (!step.imagen) continue;
          expect(step.imagen.archivo, step.titulo).not.toContain("..");
          expect(step.imagen.alt.trim(), step.titulo).not.toBe("");
          const file = join(process.cwd(), "public", guideImagePath(step.imagen.archivo));
          expect(existsSync(file), file).toBe(true);
        }
      }
    }
  });

  it("no escribe números de teléfono ni claves en el texto (el repositorio es público)", () => {
    const text = JSON.stringify(INTERNO_GUIDES);
    expect(text).not.toMatch(/\+\d{8,}/);
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(text).not.toMatch(/\bsk-[A-Za-z0-9]{10,}/);
  });

  it("el índice incluye enlaces y todas las guías, y sus ids no se repiten", () => {
    const ids = GUIDE_INDEX.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("enlaces");
    for (const guide of INTERNO_GUIDES) expect(ids).toContain(guide.id);
  });

  it("los enlaces son https y no llevan identificadores de proyecto ni claves", () => {
    for (const group of INTERNO_LINKS) {
      for (const link of group.enlaces) {
        expect(link.url, link.titulo).toMatch(/^https:\/\//);
        expect(link.url, link.titulo).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
        expect(link.url, link.titulo).not.toMatch(/\/projects\/[a-z0-9]{12,}/);
      }
    }
  });
});
