# Prueba en staging: cierre de caja

Guía para el equipo comercial. Un escenario por modo de operación. Se prueba **siempre en staging**.
El cierre es **operativo, sin valor fiscal**: no es una factura ni sustituye al cierre del TPV.

## Antes de empezar

- Restaurante de staging con una carta y usuarios: propietario o encargado, y otro de personal.
- Para el escenario 1: modo «EasyOrder lleva los pedidos y el cobro». Para el 2: «Convive con mi TPV»
  (Ajustes → Impresoras).

## Escenario 1 · EasyOrder lleva los pedidos y el cobro

1. Menú **Caja** → «Abrir turno» con fondo 100,00 y fianza 0. Esperado: aparece el turno abierto.
2. Con el usuario de personal intenta «Cerrar caja». Esperado: no aparece el botón.
3. Haz tres pedidos de mesa o mostrador: uno en efectivo (12,00), uno con tarjeta (23,00) y uno en
   efectivo que luego cancelas. Esperado: en Caja las ventas del turno suman solo lo cobrado.
4. Anota una **salida** de 8,00 «Hielo» y una **entrada** de 50,00 «Cambio». Esperado: constan con tu nombre.
5. Mira el turno: **no** se ve el efectivo esperado ni el descuadre. Esperado.
6. Escribe el efectivo contado (por ejemplo 153,00) y **Cerrar caja**. Esperado: cierre **T-000001**
   con efectivo esperado, descuadre, ventas por método, IGIC 7 % (base y cuota) y la leyenda «SIN VALOR FISCAL».
7. Imprime el cierre y descárgalo en CSV. Esperado: la leyenda sale arriba y abajo.
8. Intenta cerrar el mismo turno otra vez. Esperado: error, el cierre no se repite ni se edita.
9. Abre otro turno, ciérralo, y haz **Cerrar el día**. Esperado: cierre **D-000001**; repetirlo da error.
10. Con un turno abierto pulsa **Cerrar el día**. Esperado: pide cerrar antes los turnos abiertos.
11. En «Impuesto del resumen» cambia a IVA 10 %. Esperado: el siguiente cierre desglosa IVA 10 %.

## Escenario 2 · Convive con mi TPV

1. Menú **Caja**: no hay turnos ni cierre del día; aparece **Cierre de pedidos digitales**.
2. Haz un pedido web con tarjeta y otro por WhatsApp. Esperado: ambos salen en el resumen, por método de pago.
3. Marca uno como «Pasado al TPV» (Pedidos). Esperado: en Caja baja «pendientes de pasar» y sube «pasados».
4. **Exportar CSV**. Esperado: el archivo lista cada pedido, su estado y la referencia del TPV.
5. **Crear cierre**. Esperado: cierre **P-000001**. Los pedidos tomados en el TPV no aparecen aquí.

**Qué NO hace**: no concilia con el TPV ni emite factura; los totales son de los pedidos de EasyOrder.

## Qué apuntar si falla

Hora, restaurante, modo, paso y una foto de la pantalla.
