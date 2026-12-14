# El recinto de la cima

Lo que tiene que cumplir el recinto (montana4limpia, `FOURTH_BARE` en
`src/world/montana2.ts`). Acordado con Juan el 2026-12-14. Cualquier cambio en
el recinto se mide contra toda esta lista, no solo contra lo que se tocó.

## Qué es

Un altar olvidado de la felicidad como consumo: un parque temático religioso,
una atracción turística abandonada. Después de todo el martirio de arrastrar la
piedra, la recompensa es una experiencia frívola y chabacana. Hasta acá nada
moderno (ver «antiguo hasta el final»); en la cima aparece todo junto.

## 1. Geografía

- Toda la cima del norte tallada como un cráter: un solo nivel de piso
  (~224–229), con relieve menudo y dunas chicas.
- Los bordes se hunden de a poco. Nada de murallas, peñascos puestos para tapar,
  pozos aparte ni zanjas.
- Respeta la geografía del mapa: tiene que parecer de la montaña, no algo
  puesto a propósito ni hecho a medias. Se compara el relieve sombreado antes y
  después.
- Puede ser más grande si hace falta lugar para más atractivos.
- Hecho 2026-12-14: el cráter se hundió ~6 m más (piso ~220) y se agrandó al
  este: unos 70 m de piso de este a oeste. Al norte, la misma loma hace de
  borde (8–12 m), sin lomos agregados. Delante del escenario la explanada está
  más barrida (sin las dunas que tapaban el cartel); el resto, con dunas.

## 2. Entradas

- No hay ruta: el jugador elige por dónde subir. Las entradas van donde la
  gente llega naturalmente (`tools/approach.ts`, ver abajo): **norte y sur**.
  La del este se sacó (2026-12-14): casi nadie llega por ahí.
- Cada entrada es una quebrada en V que sigue la caída del terreno. Se sube
  caminando y con la piedra, sin pasar los 30°.
- La llegada por los pasillos se siente épica, como ir a descubrir el santo
  grial: se angostan, se hunden y recién al final se abren al recinto.
- Hecho 2026-12-14: quebradas en V que bajan parejo hasta el piso
  (`node tools/pasillos.ts`, metro a metro). Norte: 50 m, hasta 8°, hundida
  hasta 8 m; baja hacia el sur con la loma tapando el cartel y dobla al oeste:
  el cartel asoma, enmarcado por la quebrada, a ~26 m de la salida. Sur: 104 m,
  ~28° (hasta 33° en algún metro), un cañadón de hasta 30 m; asoma desde lo
  alto de la pared, a ~32 m de pisar el piso.

## 3. El cartel y cuándo se ve

- El cartel está contra la pared del fondo, como un escenario armado con
  criterio estético, y todas las entradas desembocan delante de él.
- Desde afuera no se ve: a más de 10 m del borde, desde ningún lado. Tampoco
  desde la boca de ninguna entrada.
- Se ve al salir de cada pasillo al piso: entero, de frente (a no más de ~35° de
  su frente), sin nada que lo tape, entre 40 y 90 m.
- Derecho y apoyado: las patas tocan el suelo, nada flota ni se ve en diagonal.
- Tamaño: 0,8 (25 m de ancho) por ahora.
- Hecho 2026-12-14: en −70,5 / 158, en un nicho tallado al pie de la loma del
  panel, mirando a la mitad entre las dos salidas (19° y 21° del frente, a 43 y
  42 m). `node tools/recinto-check.ts`: todo ✓.

## 4. La luz

- Panel solar y caja eléctrica con chispas en el pico, detrás del cartel
  (−98 / 170). Desde la subida, solo un destello ambiguo.
- La loma del panel no hace falta pisarla: está solo para explicar la luz.

## 5. Lo que hay adentro

- Basura (contenedor, bolsas, tacho) y las piedras de otros como ofrendas,
  todas frente al cartel (Juan, 2026-12-14).
- Más atractivos: los decide y los trae Juan.
- Nada tapa la vista del cartel desde las entradas; nada flota ni se hunde.

## 6. El final

- La subida termina al entrar al recinto, después de un rato: cuando el
  jugador deja la piedra frente al cartel, entre las otras.
- Frente al cartel, un par de meteoritos de otros como ofrendas anteriores,
  para que se entienda que la piedra va ahí.

## 7. Falta definir

- El tamaño del cartel.

## Por dónde llega la gente (2026-12-14)

`node tools/approach.ts mapa.png` simula jugadores con gustos distintos (más
corto o más tendido, cada uno prefiere otras laderas), con tope de 44°. Con la
cima sin tallar (`NATURAL=1`), saliendo de:

| Desde | Llegan por |
| --- | --- |
| La salida, derecho | el norte: 37 de 40 entre −34/190 y −14/184; 3 por el sur |
| Rellanos 1, 2 y 3 (el hombro) | el norte / noreste, −14/184: casi todos |
| Rellano 4 (157 / 30) | el sur, −15/103: 23 de 24 |

O sea: dos llegadas naturales, **norte** (los que van derecho o por el hombro)
y **sur** (los que siguen el hombro hasta el rellano 4 y doblan). Por el este
(56/145) casi nadie: 1 de 24.
