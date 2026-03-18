# styleIA

## Objetivo visual
- UI de tipo dashboard moderno, oscuro, limpio y centrado en productividad.
- Contraste alto para lectura de texto largo (transcripciones).
- Superficies con transparencia sutil y enfoque en profundidad (glass + sombras suaves).

## Tokens base usados
- Fondo principal: gradiente radial azul-violeta oscuro.
- Texto principal: `#e9ebff`.
- Texto secundario: opacidad reducida del principal.
- Superficies: `rgba(14, 17, 34, 0.82)` y variaciones.
- Borde suave: blanco con opacidad baja (`rgba(255,255,255,0.1 - 0.3)`).
- Primario de acción: gradiente cian/índigo para CTA.

## Reglas de componentes
- Sidebar fijo por columna, con estado activo en herramienta.
- Navbar superior para contexto de módulo y estado del producto.
- Card principal para cada herramienta, con:
  - encabezado claro,
  - acciones principales/secundarias,
  - estados (`loading`, `error`, `ready`),
  - área editable amplia.

## Motion & interacción
- Entrada de vistas: fade + desplazamiento vertical corto.
- Hover de botones: elevación mínima (`translateY(-1px)`).
- Spinner en acciones asíncronas.
- Mensajes de error con aparición/desaparición animada.

## Escalabilidad para siguientes iteraciones
- Mantener un solo patrón de layout (`sidebar + navbar + workspace`).
- Reutilizar variantes de botones (`btn-primary`, `btn-secondary`).
- Cada herramienta nueva vive como card dentro del workspace.
- Mantener densidad visual consistente con paddings de 10–28px.
