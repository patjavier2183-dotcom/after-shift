# Five30: preparación Didit Sandbox (29 diciembre 2026)
Estado: módulo aislado probado con datos ficticios. **NO desplegado, NO integrado a producción, NO habilita contenido, publicación ni cobros.** No se cambió five30-desarrollo, main, Cloudflare, Supabase o Didit. Ninguna solicitud real ni gasto.

## Modelo
- Crear dos workflows en la aplicación Sandbox de FIVE30 DIGITAL SpA, nunca Live: creadores documento (edad mínima 18), liveness, face match y AML antes de operaciones financieras; suscriptores edad mínima 18, inicialmente documento/liveness/face match. El diseño final puede usar estimación de edad y fallback documental si no hay evidencia suficiente; hasta validar su payload no se concede aprobación por selfie sola.
- Configurar webhook V3 de Sandbox para status.updated y data.updated. Clave sk_test_ y secreto solo en el entorno servidor, jamás en la app.js, five30-config.js, frontend, repo o URL.
- Crear sesión autenticada por un tester sintético autorizado; vincular workflow, usuario y rol del lado servidor. Redirección a verify.didit.me. No introducir nombres, teléfonos, imágenes, cédulas ni identidades reales, ni siquiera en Sandbox, ya que los archivos capturados pueden almacenarse aunque el resultado sea simulado.
- Usar escenarios approve / decline_minimum_age / decline_document_expired / decline_aml_hit y Simulate de Sandbox; confirmar resultado firmado y asociación con sesión. El estado devuelto por callback URL es informativo, nunca autorizado. Nunca aceptar X-Signature-Simple para decisiones.
- Registrar únicamente session_id, user_id sintético, entorno, workflow_id, rol y estado. No persistir respuestas completas, imágenes, documentos o URL (token).
- Los resultados sandbox_pending/sandbox_blocked/sandbox_passed deben permanecer en almacén de prueba aislado. productionAccess es siempre false. No usar la base de datos original de producción para pruebas. El archivo five30-config.js actual apunta a la base original; no se ha cambiado.

## Adaptadores pendientes (bloqueadores reales)
1. Validar en un backend aislado con autenticación verificada en servidor. authenticateTester debe consultar cuenta/rol de prueba en allowlist controlada por servidor; nunca user_metadata editable, cuerpo JSON, query ni una casilla del usuario.
2. Implementar store.reserve con reserva atómica y límite de frecuencia, idempotency key y expiración de reservas; store.bind y getLatest/getSession deben verificar que solo permanezca sesión más reciente por rol; store.applyOnce tiene que deduplicar event_id en transacción, ignorar evento anterior por createdAt y bloquear ante conflicto de igual timestamp. Para cambios en estado de usuario (bloqueo/moderación) y revisiones, diseñar revocación.
3. Añadir rutas servidor de prueba, CSRF/allowlist de origen, límites de tamaño, rate limiting, registros solo de diagnóstico sin datos personales, códigos de error 4xx/5xx apropiados y pruebas de repetición/orden/expiración; webhook debe responder en menos de cinco segundos.
4. Conectar secretos Sandbox segregados y IDs de workflows confirmados en consola. No se poseen aquí. Validar con Send test event; comprobar muestra válida/alterada, firma, aprobación, edad insuficiente, rechazo, revisión y revocación. Manejar diferencias de canonicalización usando firma raw completa cuando disponible. Un evento desconocido nunca puede autorizar.
5. La versión actual no aplica el KYC mediante políticas de seguridad a posts/post_content/storage. Antes de ningún lanzamiento real, separar resultados Sandbox y Live, añadir gate servidor/RLS y storage privado, limitar lectura de contenido restringido, publicación y cobros a roles y verificaciones Live aprobadas separadamente. Aprobación de Didit no reemplaza verificación de consentimiento, moderación ni aprobación de Flow. No usar claim editable user_metadata. No habilitar acceso hasta pruebas RLS contra clientes anónimos/sin KYC y verificación explícita de revocación.
6. Revisión y autorización separadas antes de configurar Live, habilitar cobros, mover datos reales, publicar contenido restringido o fusionar esta rama.

## Prueba
En Node.js >= 20: `node sandbox-preparation/didit-sandbox.test.mjs`. 21 verificaciones sintéticas ejecutadas localmente, sin red. La prueba de evento real Didit y los adaptadores/seguridad de base no se han ejecutado.

## Documentación oficial
- https://docs.didit.me/getting-started/quick-start
- https://docs.didit.me/integration/webhooks
- https://docs.didit.me/reference/data-models
- https://docs.didit.me/integration/sandbox-testing
- https://docs.didit.me/sessions-api/create-session

## 30 diciembre: prueba integral local
Se añadieron `didit-local-harness.mjs` y `didit-e2e.test.mjs` para ejecutar rutas locales `/api/sandbox/start`, `/api/sandbox/webhook`, `/api/sandbox/status` y `/api/sandbox/probe` mediante objetos Fetch Request/Response. El proveedor y la autenticación son fixtures ficticios. No se inicia servidor de red ni se envían peticiones a Didit. El almacenamiento es memoria local de proceso único, **no un adaptador persistente ni transaccional apto para producción**.
 
Ejecutar con Node.js 20+:
```bash
node sandbox-preparation/didit-sandbox.test.mjs
node sandbox-preparation/didit-e2e.test.mjs
```

Resultados verificados (Node 24): 27 escenarios agrupados pasaron, incluido acceso sin sesión, roles falsificados, callback fingido, firma alterada/ausente/vencida, app/ambiente/workflow/usuario incorrecto, aprobación documental para adulto/evidencia facial y AML, idempotencia, identidad ajena, revocación, eventos fuera de orden y conflictivos, inicio de una nueva verificación y aislamiento de eventos anteriores, menor de 18 aún con estado Approved, justo 18, selfie sin evidencia documental, In Review, verificación fallida, AML fallida, falla del proveedor, entrada excesiva y acceso productivo inexistente. Cinco llamadas al proveedor **simulado**, cero a proveedor real. El probe solo responde texto ficticio al resultado aprobado; no concede acceso a contenido/pagos. Ningún archivo de identidad ni datos de personas.

**Pendiente real:** el panel Didit hoy volvió a pantalla Sign in y no hay sesión abierta. Para ejecutar la prueba con Didit real en modo Sandbox se requiere restablecer el acceso de cuenta mediante el método habitual sin compartir contraseña, abrir solo Sandbox, verificar o crear los dos workflows, configurar el receptor de pruebas autenticado y sus secretos en un entorno seguro aislado. Correr escenarios de Didit Sandbox con documentos de muestra y confirmar webhooks firmados con el servicio real. No señalar esta prueba como verificación real de usuario ni aprobación para producción. No se activó Live, cobros ni despliegue.
