# Five30 — laboratorio privado: lista de espera y referidos
**31/12/2026 · prototipo aislado, no publicado.**

Este módulo permite demostrar cómo funcionaría una lista de novedades de Five30 con atribución de un enlace de referido. **No crea cuentas Five30, no verifica identidad ni edad real, no habilita contenido restringido, no integra Didit ni Flow, no recauda dinero ni promete recompensas.** No usar con personas reales. Las únicas direcciones admisibles terminan en @example.test; no hay envío de correo, endpoints HTTP, sistema de sesiones, DB, almacenamiento de producción, archivos de identidad ni tracking real.

## Propuesta visual y texto de prueba (no publicar aún)
- Encabezado: «Five30 — YOUR WAY».
- Texto: «Estamos preparando Five30. Si tienes 18 años o más, puedes anotarte para recibir novedades cuando esté disponible».
- Campo único: correo electrónico.
- Casilla separada, sin selección automática: «Declaro ser mayor de 18 años». La declaración es intención de público adulto, no comprobación de edad.
- Casilla separada, sin selección automática: «Acepto recibir novedades de Five30 y entiendo que puedo darme de baja o pedir la eliminación de mis datos». Mostrar antes de solicitarla el aviso de privacidad, finalidades, contacto y versión.
- CTA: «Quiero recibir novedades».
- Confirmación genérica: «Si corresponde, recibirás un enlace para confirmar tu inscripción». No promete una fecha de lanzamiento.
- Referidos: al confirmar y entrar mediante sesión de servidor, se podría visualizar un enlace generado con un código opaco. «Compartir invitación»; no pedir correos de amigos, no enviar mensajes a terceros, sin comisión/premio/descuento garantizado.
- En toda pantalla: «Esto no crea una cuenta ni da acceso a la plataforma. El lanzamiento está sujeto a las comprobaciones de seguridad». Ofrecer baja y eliminación con autenticación segura.

## Reproducir
`node docs/waitlist-lab/waitlist-lab.test.mjs` (Node 18+, criptografía estándar de Node, sin dependencias externas).
Resultado verificado el 31/12/2026: 23/23 casos. Se ejecutó Node v24.24.0 con exactamente el módulo y la suite, importando el módulo desde un Data URL para evitar escrituras de archivos; no se usó un servidor ni servicios en línea.
Ver `test-result.json` para evidencia detallada.

## Diseño de autorización y minimización
- Estado pending → confirmed → opted_out/deleted. El usuario aporta solo email de prueba, declaración de intención +18, consentimiento explícito y versión. No pide foto, documento, teléfono, nombre, fecha de nacimiento, IP, dirección, cookie o cuenta de red social.
- La búsqueda interna utiliza HMAC-SHA256 con clave de servidor, no hash público de correo. El email se guarda cifrado AES-256-GCM con nonce aleatorio y clave independiente. El laboratorio genera claves efímeras al ejecutar los tests; no guarda ni transmite claves.
- Alta normaliza correo de prueba, valida consentimiento estricto, usa índice único. Alta repetida devuelve respuesta genérica, conserva primera atribución y no crea otro token ni mensaje. La respuesta no revela registro previo.
- Token de confirmación aleatorio 256 bits de un uso, TTL 24 h, hash HMAC privado; la simulación de bandeja de salida retiene solo ID/token/expiración. No se envía correo. Token inválido, expirado o repetido falla. El código de referido aleatorio 128 bits se crea solo tras confirmar email. No contiene información personal ni ID de cuenta.
- El referido se comprueba por lookup interno del código existente y activo; se rechaza inexistente, manipulado o propio. Ignora cualquier referrerId, actor, estado o recompensa aportado por el cliente. Conserva atribución de alta original incluso si se repite con otro código. Contabiliza únicamente confirmación de la dirección, no visitas, clics, pagos ni clientes.
- Los tags de campaña admitidos son una enumeración (Instagram, Facebook, orgánico), no texto libre. Son señales orientativas; cualquier persona podría copiar un enlace válido o visitar otra campaña. No hay incentivos financieros, no se usan métricas como prueba de identidad ni atribución publicitaria garantizada. No se implementa seguimiento web de terceros.
- Consultar un código personal, baja y eliminación requieren actor autenticado enlazado por el servidor al registro. La sesión **no está integrada**: el actor en pruebas es un fixture confiable, no parámetros cliente. La baja borra email cifrado, token y código, anula referencias y conserva una clave HMAC de supresión para evitar reactivar correo por duplicado. Borrado elimina fila e índices/token/salida; borra referencias al registro en otras filas. No conserva datos identificatorios de la persona eliminada; el origen agregado «referral» de otra inscripción puede permanecer sin vínculo al referrer.
- Métricas solo para rol de servidor marketing_aggregate con MFA AAL2. Devuelve pendientes, confirmadas, confirmadas orgánicas/referidas y campañas agregadas; oculta estratos pequeños de campaña (<5), sin emails, códigos ni datos por persona. Baja/eliminación se excluyen de conteos actuales. En producción limitar frecuencia/rango de informes y acceso para evitar inferencia por diferencias de series.

## Integración futura, pendiente y no autorizada
Antes de una lista real: revisión legal de aviso/consentimiento/finalidad/legalidad/retención, canal verificable de baja y borrado, gestión de claves, autenticación de sesión a partir de email verificado, correo transaccional autorizado, rate limits/antiabuso, índices de unicidad y transacciones serializables de alta-confirmación-baja, expiración/purga de pendientes, re-consentimiento explícito después de baja, tests de concurrencia y acceso directo. Enviar únicamente mensajes autorizados y no incluir material adulto en correos de pre-lanzamiento.

**No activar colección real ni integrar con la web hasta que Didit esté listo, seguridad validada y se autorice el paso por separado.** Los registros de novedades no son usuarios de Five30; verificación de email y declaración de intención no sustituyen identidad/edad de Didit. El entorno real no debe habilitar nunca contenido restringido, publicación ni pagos basados en este módulo.

No se aplicó migración, no se modificó Supabase/Cloudflare/Didit/Flow, no se creó PR ni se desplegó. Commit con prefijo [CF-Pages-Skip] [skip ci] según documentación oficial de Cloudflare para omitir build automático: https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/#skipping-a-build-via-a-commit-message .
