# Secretos de un solo uso

[![CI](https://github.com/nicolasignaciomunoznunez/secretos-un-solo-uso/actions/workflows/ci.yml/badge.svg)](https://github.com/nicolasignaciomunoznunez/secretos-un-solo-uso/actions/workflows/ci.yml)

Envía contraseñas y archivos con un enlace que se destruye al abrirlo. El contenido se cifra en el navegador y el servidor nunca recibe la clave. Node.js con Express, React y MySQL.

![Formulario para crear un secreto](docs/crear.png)

## Qué hace

- **Cifrado de extremo a extremo.** AES-256-GCM con WebCrypto. La clave va después del `#` del enlace, la parte que el navegador no envía al servidor.
- **Una sola lectura.** Entregar y borrar ocurren en la misma transacción. Si dos personas abren a la vez, solo una lo recibe.
- **Contraseña opcional.** Al quinto error el secreto se destruye.
- **Aviso de intercepción.** Quien llega tarde ve cuándo se abrió, para saber si otra persona lo leyó.
- **Seguimiento.** Quien lo creó ve si ya lo leyeron y puede destruirlo antes, sin poder leerlo desde ahí.
- **Web y terminal.** Las dos usan el mismo paquete de cifrado.

| Al recibirlo | Si ya fue leído |
| --- | --- |
| ![Aviso antes de abrir el secreto](docs/leer.png) | ![Aviso de que el secreto ya fue leído](docs/leido.png) |

## Cómo funciona

```mermaid
sequenceDiagram
    participant A as Quien envía
    participant S as Servidor
    participant B as Quien recibe
    A->>A: Genera la clave y cifra
    A->>S: id, contenido cifrado y SHA-256 de la prueba de acceso
    A-->>B: Enlace con la clave, por correo o chat
    B->>S: ¿Existe este id? (no lo gasta)
    B->>S: Prueba de acceso
    S->>S: Compara, borra y confirma
    S->>B: Contenido cifrado
    B->>B: Descifra
```

El enlace lleva 256 bits al azar. De ahí salen con HKDF tres valores independientes: el **id** que ubica el secreto, la **prueba de acceso** que autoriza a leerlo y la **clave de cifrado**, que no sale del equipo. Si hay contraseña, se procesa con PBKDF2 (600.000 iteraciones) y se mezcla en los dos últimos.

## Probarlo

Con Docker:

```bash
cp .env.example .env
# Completa DB_PASSWORD y DB_ADMIN_PASSWORD (openssl rand -hex 32 sirve para ambas)
docker compose up -d --build
```

La aplicación queda en <http://localhost:3000>.

Para desarrollar, con Node.js 22 y MySQL 8 en tu equipo:

```bash
npm ci
npm run db:migrate   # crea la base, la tabla y la cuenta de la aplicación
npm run dev:api      # en una terminal
npm run dev:web      # en otra: http://localhost:5173
```

Desde la terminal:

```bash
printf %s "$TOKEN" | npm run -s secreto -- crear --vence 1h
npm run -s secreto -- crear --archivo llave.pem --clave
npm run -s secreto -- leer        # pide el enlace
```

## Decisiones de seguridad

| Riesgo | Qué se hace | Dónde |
| --- | --- | --- |
| Robo de la base | Solo hay contenido cifrado y hashes. Sin el enlace no se puede descifrar ni probar contraseñas. | [`crypto`](packages/crypto/src/index.js) |
| Doble lectura simultánea | `SELECT … FOR UPDATE` y borrado en la misma transacción. Una prueba cruza diez lecturas por ronda. | [`store.js`](api/src/store.js) |
| Vistas previas y antivirus que gastan el enlace | Consultar no destruye; hace falta pulsar el botón. | [`routes.js`](api/src/routes.js) |
| Fuerza bruta de la contraseña | El servidor cuenta los intentos dentro de la misma transacción. | [`store.js`](api/src/store.js) |
| XSS que lea la clave | CSP sin scripts en línea ni de terceros, y Trusted Types. | [`security.js`](api/src/middleware/security.js) |
| Archivos maliciosos | Se descargan con tipo genérico, nunca se abren en el sitio. La terminal limpia el nombre y no pisa archivos. | [`ReadPage.jsx`](web/src/pages/ReadPage.jsx), [`commands.js`](cli/src/commands.js) |
| Fugas en registros | No se registran el id, la IP, las cabeceras ni el contenido. | [`app.js`](api/src/app.js) |
| El tamaño delata el contenido | Relleno Padmé: todo secreto corto ocupa lo mismo. | [`crypto`](packages/crypto/src/index.js) |
| Llenar el disco | Tope por secreto, 20 MB diarios por IP y tope total. | [`config.js`](api/src/config.js) |
| Secretos que manejan la terminal de quien los lee | En pantalla, los caracteres de control se muestran como código. Con la salida redirigida, el texto sale exacto. | [`text.js`](cli/src/text.js) |
| Crear sin la contraseña pedida | Con `--clave`, si queda vacía o no coincide al repetirla, no se crea nada. | [`index.js`](cli/src/index.js) |
| Compromiso de la API | Su cuenta de MySQL solo accede a una tabla y no puede cambiarla. | [`migrate.js`](api/src/migrate.js) |

### Límites conocidos

- **Hay que confiar en quien publica la página.** Un servidor comprometido podría entregar un JavaScript que robe la clave. La herramienta de terminal evita ese riesgo, porque su código no viene del servidor.
- **Quien tenga el enlace puede leerlo.** Si se intercepta, la contraseña enviada por otro medio es la que protege.
- **Se entrega como máximo una vez.** Si la conexión se corta justo después de borrar, el secreto se pierde y hay que crear otro.
- **Borrar no es triturar.** El contenido cifrado puede quedar un tiempo en respaldos o en el binlog de MySQL, aunque sin la clave no sirve. `compose.yaml` desactiva el binlog.
- **Muchas IP coordinadas pueden agotar el espacio.** El cupo frena a una sola dirección. Con las opciones por defecto, a unas siete les alcanza para impedir secretos nuevos hasta que venzan los suyos. Los ya creados no se pierden.
- Los límites por IP se cuentan en la memoria del proceso y se reinician con él. Con varias instancias hay que llevarlos a un almacén compartido, como Redis.

## Pruebas

```bash
npm test             # cifrado, API y terminal
npm run build && npm run test:e2e   # recorrido completo en Chrome
npm run lint
```

Las pruebas usan MySQL real y la misma cuenta de permisos mínimos que la aplicación. Cada archivo crea su propia base y la borra al terminar. La conexión administradora se indica con `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_ADMIN_USER` y `TEST_DB_ADMIN_PASSWORD`.

## Estructura

```
api/              API en Express, migraciones y pruebas
web/              Interfaz en React con Vite
cli/              Herramienta de terminal
packages/crypto/  Cifrado compartido por la web y la terminal
```
