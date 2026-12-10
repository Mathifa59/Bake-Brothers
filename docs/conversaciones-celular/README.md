# Conversaciones en celular (rama `feature/conversaciones-celular`)

Capturas de la demo local (datos de ejemplo), en `antes/` y `despues/`, a 375 y 430 px (y 1440 px en escritorio).

- **Pantalla completa en celular:** al abrir un chat se oculta el menú de módulos. Arriba, una barra de una línea:
  ← volver, nombre y teléfono, etiqueta de estado y ⋮ (Tomar conversación, Devolver al bot, Cerrar, Crear pedido y
  Datos del cliente, que abre una hoja desde abajo). Un punto naranja en ⋮ avisa «pago por revisar».
- **«Esperando persona»:** un solo botón «Tomar conversación», justo encima del cuadro de escribir.
- **Solo los mensajes se desplazan:** barra y cuadro fijos; la página no se mueve (sin rebote ni scroll horizontal).
  El alto es el de la parte visible de la pantalla (`visualViewport`, con `100dvh` de respaldo), así el teclado no
  tapa el cuadro; respeta el notch y la barra de gestos (`safe-area-inset`).
- **Al abrir** baja al último mensaje; si llega uno nuevo y estabas abajo, baja solo; si no, aparece
  «↓ N nuevos mensajes». Las fotos que terminan de cargar no te sacan del final.
- **Ventana de 24 h:** una línea chica encima del cuadro de escribir.
- **Burbujas:** máximo 75 % del ancho. La foto se dibuja con su proporción real (hasta 260 × 320 px) y la burbuja toma
  su ancho: sin espacio en blanco al costado.
- **Lista:** filtros en una sola fila deslizable, buscador y local en una fila, filas compactas con inicial, nombre,
  hora, último mensaje, no leídos y estado.
- **Escritorio:** lista + chat a todo el ancho, cada uno con su propio scroll, del alto de la ventana.
- En el celular, Enter hace salto de línea (se envía con el botón); en escritorio, Enter envía.
