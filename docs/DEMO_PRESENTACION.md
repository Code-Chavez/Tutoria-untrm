# Datos de demostración y guion de presentación (issue #265)

Todo lo que crea este script es **ficticio** y se genera por la API pública, con las mismas reglas que usa la aplicación. Sirve para presentar el sistema con un conjunto de datos limpio y coherente que recorre los casos del certificado del docente tutor.

## Cómo cargarlos

Necesita la API en marcha, la bandeja de correo de pruebas (Mailpit) y la cuenta del Administrador DBU sembrada (sus datos están en `docs/ACEPTACION_RELEASE_v0.4.0.md`, paso 0).

```bash
cd server
DEMO_ADMIN_EMAIL=<correo del Administrador DBU> DEMO_ADMIN_PASSWORD=<su contraseña> \
API_URL=http://localhost:3000/api MAILPIT_URL=http://localhost:8025 \
npm run seed:demo
```

- Se puede ejecutar varias veces: lo que ya existe no se duplica.
- `DEMO_REFRESH_IMAGES=1` vuelve a subir las imágenes del certificado (no cambia los PDF ya generados).
- El correo de aceptación del docente llega a Mailpit y de ahí el script toma el enlace de un solo uso, igual que lo haría el docente.
- Úselo sobre una base limpia (sembrada con `prisma/seed.ts`). En una base con residuos de pruebas, esos usuarios se mezclan en las listas.

## Qué crea

| Escuela | Docentes | Qué muestra |
|---|---|---|
| Ingeniería de Sistemas | 9 | Certificado emitido; un docente listo para generar; aceptados sin sesiones; pendiente de aceptar (2); rechazada (1, con motivo); sin asignación (1) |
| Ingeniería Mecánica Eléctrica | 5 | Certificado anulado; aceptada sin sesiones; pendiente de aceptar (2); sin asignación (1) |
| Administración de Empresas (Sede Central y Filial Bagua Grande) | 9 | Una sola carrera en dos sedes: certificado emitido en la Central («Chachapoyas») y otro en la filial («Bagua Grande»); aceptados sin sesiones; pendientes de aceptar (3); sin asignación (2) |
| Ingeniería Mecatrónica (Sede Bagua) | 5 | Certificado emitido; un docente listo para generar; aceptada sin sesiones; pendiente de aceptar (1); sin asignación (1) |
| Ingeniería en Ciberseguridad (Sede Bagua) | 4 | Certificado emitido; aceptada sin sesiones; pendiente de aceptar (1); sin asignación (1) |

- Las dos escuelas de Bagua (Mecatrónica y Ciberseguridad) se crean aparte en la base (no hay API para crear escuelas) y se asignan a Sede Bagua; el script solo las llena. Administración de Empresas se dicta en la Sede Central y en la Filial Bagua Grande, y el script le asigna ambas sedes. Su certificado imprime la ciudad de esa sede.
- Las imágenes del certificado: logo de la universidad, logo y sello de fondo por facultad (FISME y FCEA) y la firma del Administrador DBU. Para los certificados emitidos o listos crea además un tutorado ficticio y una sesión realizada.
- «Pendiente de aceptar» incluye a los docentes recién designados: designar ya envía la solicitud de aceptación, por eso no hay un estado «sin solicitar» que se pueda crear.
- Los logotipos son dibujos ficticios, no los institucionales. Se reemplazan desde *Certificados → Diseño del certificado* cuando se entregue el diseño original.

## Guion sugerido (10 minutos)

Abrir con el Administrador DBU. **Presentar a 1920 × 1080**; en una pantalla de 1366 px, bajar el zoom del navegador al 80 % para ver la columna de acciones sin desplazar la tabla.

1. **Gestión → Periodo académico → Docentes tutores.** La lista de todos los docentes del periodo 2026-II con su designación y el estado de su certificado.
2. Filtrar por **Designación**: Rechazada (1), Pendiente de aceptar (6), Sin asignación, Aceptada (9).
3. Filtrar por **Certificado → Emitido** y pulsar **Ver certificado** → **Descargar PDF**.
4. Filtrar **Sin certificado** y **Aceptada**, y pulsar **Generar certificado** en el docente que ya tiene una sesión realizada.
5. En **Certificados**, mostrar el *Anulado* (con su motivo) y que sin sesiones realizadas no se puede generar.
6. Abrir **Diseño del certificado** para subir o cambiar logos, sello, diseño de fondo y firma.
7. En **Cierre de periodo**, mostrar el cuadro de confirmación, que ahora dice `Nombre del periodo "2026-II"`. No cerrar el periodo si se va a seguir presentando.

## Lo que se dice claro en la presentación

- Las personas, los logotipos y las firmas de este guion son **ficticios**: los PDF generados con estos datos no deben entregarse. La firma es una imagen, no una firma digital.
- La autoridad que firma y el departamento de cada escuela son ficticios y se editan en *Certificados → Diseño del certificado*; el título y el texto del certificado también (no los cambie antes de presentar si no quiere que difieran de los PDF ya generados). En *Sedes*, la Filial Bagua Grande queda marcada como filial.
- La ciudad de la fecha es la de la sede de la escuela (Configuración → Sedes → «Ciudad de la sede»); si la sede no tiene ciudad se imprime Chachapoyas.
