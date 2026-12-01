# Herramientas comerciales

## Estimador de impresión

[`estimador-impresion.html`](estimador-impresion.html) es una página de un solo archivo (sin
servidor ni dependencias, salvo las fuentes de Google, que tienen alternativa) que ayuda a la
comercial a elegir cómo imprimir las comandas de un cliente. Se abre desde el móvil o la tablet.

La comercial marca el nombre del cliente, sus equipos, la impresora que tiene, cuántas quiere,
si quiere impresión automática y, si necesita una nueva, si la compra o la alquila a Konnecttia.
La página recomienda el método más simple para Konnecttia y barato para el cliente, con pasos,
modelos de impresora, avisos y alternativas, y permite copiar el resumen.

### Quién es la fuente

**El archivo de este repositorio es la fuente.** La versión publicada como Artifact de Claude es
una copia para abrirla cómodamente desde el teléfono. Para cambiar la plantilla:

1. Editar `estimador-impresion.html` en una rama `docs/...` y abrir un PR.
2. Al fusionarlo, pedir a Claude que publique de nuevo el archivo en el mismo Artifact, para que
   no haya dos versiones distintas.

La lógica está en la función `recomendar()` y el catálogo de modelos en `MODELOS`.

### Qué refleja y qué no

- Se basa en lo que EasyOrder hace hoy: botón **Comanda** del panel y Chrome en modo kiosco
  (`--kiosk-printing`) en Windows. Ver `docs/comercial/prueba-impresion-comanda.md`.
- Puente de impresión, impresión en la nube y destinos de impresión (cocina y caja) **no existen**
  todavía: salen siempre como «futuro, sin construir».
- Los modelos de impresora y los precios no están verificados en Amazon.es.
- El **alquiler de impresoras** es una idea en estudio: no hay tarifa, fianza ni contrato definidos.
  La página lo dice en cada recomendación.
- Cuando cambie lo construido (por ejemplo, si se hace el puente de impresión), hay que actualizar
  `recomendar()` y este documento en el mismo PR.
