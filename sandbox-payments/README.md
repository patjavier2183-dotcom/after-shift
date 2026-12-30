# Five30 — laboratorio aislado de pasarelas (sin dinero real)

Este código es una prueba **de servidor y en memoria**. Sólo acepta identificadores sintéticos `sim_*` y adaptadores `mock-*`; no contiene credenciales de clientes, rutas HTTP públicas, SDK de proveedores reales, cuentas bancarias, enlaces de checkout reales ni acceso a contenido. La portada y el laboratorio de pagos que usa el sitio no se modifican. No importar estos módulos a una página web ni interpretar el estado `paid` de esta prueba como autorización para ver contenido real.

## Ejecutar desde el repositorio

Node.js 20 o superior, sin dependencias:

```sh
node --test sandbox-payments/payments.test.mjs
```

El punto de entrada de esta prueba es la clase `SandboxPaymentRouter`. `mock-adapter.mjs` contiene implementaciones HMAC y sesiones **ficticias**. `quote-template.mjs` contiene una plantilla de condiciones comerciales no aprobadas, con costos desconocidos expresados como `null`. No habilita pasarelas. No hay ningún método que realice HTTP, envíe dinero ni invoque Supabase.

## Modelo

1. El servidor registra una orden inmutable con comprador, creador, importe en unidad menor (CLP = pesos enteros), moneda, modalidad y, si corresponde, identificador de suscripción y período. Antes de una futura implementación real, importe y cuenta se obtendrán de datos verificados del servidor, jamás del cliente.
2. `offers` muestra sólo adaptadores y medios *ficticios* capaces de procesar esa moneda y modalidad. Una suscripción requiere capacidad explícita de recurrencia y queda fijada al proveedor seleccionado; el período se registra una sola vez.
3. `checkout` reserva un único intento en una transacción antes de pedir sesión al adaptador. El mismo intento usa siempre la misma clave de idempotencia. Un timeout deja la orden en `uncertain`, no permite cambiar de pasarela ni reenviar la orden. Una negativa sólo libera el intento ante un evento autenticado de **finalidad sin cargo** en el protocolo del proveedor. Una redirección del comprador o el resultado de crear sesión no se considera aprobación de pago.
4. `ingestWebhook`: la firma se valida en el adaptador sobre cuerpo crudo y marca temporal, antes de parsear JSON. Se valida referencia de sesión, orden, intento, pasarela, monto y moneda. Una transacción conjunta deduplica evento y cargo y genera los importes del pago. Repetir evento o cargo no duplica ingreso. Un segundo éxito contradictorio de otro intento levanta revisión y bloquea nuevas acciones; podría haber un cargo externo que requiere conciliación/reembolso manual, no se promete eliminar errores contradictorios de bancos.
5. Se registra por separado captura, abono y liberación de reserva. El 80% del bruto corresponde al creador, el 20% bruto a plataforma; las comisiones del proveedor se descuentan del margen de la plataforma. La reserva es dinero temporalmente retenido, no costo permanente. Se comprueba el monto del abono y cada liberación. No se habilita pago al creador si fondos liquidados disponibles no cubren su importe íntegro.
6. `requestMockPayout` reserva fondos antes de invocar el adaptador **ficticio**, usa una clave idempotente y bloquea reintentos si el resultado es incierto. Ninguna cuenta bancaria ni destinatario real se usa. Identidad/consentimiento y elegibilidad comercial son controles externos pendientes.

Ejemplo matemático en CLP (no cotización): venta 1.000.000, creador 800.000, comisión 155.000, reserva 100.000. Margen bruto plataforma antes de otros impuestos/gastos: 45.000. Abono inicial 745.000, después de liberar reserva 845.000. No se confunde la reserva con un gasto ni se paga al creador antes de disponer de 800.000. Una cuota anual queda aparte, en su moneda original. No hacemos conversiones FX implícitas ni asumimos que IVA es gasto fiscal definitivo. El enrutador exige moneda explícita de comisión, reserva y liquidación igual a la de la venta; la estimación de cotización rechaza monedas desconocidas o desiguales, hasta desarrollar un modelo FX conciliado.

## Contrato de adaptadores

- `capabilities`: monedas, métodos, recurrencia, liquidación/payout y definición explícita de finalidad sin cargo.
- `createCheckout(request)`: sesión asociada a una orden y clave idempotente.
- `verifyWebhook({rawBody,headers,now})`: autentica conforme al protocolo propio del proveedor y normaliza eventos. La HMAC de laboratorio no equivale al formato de ningún proveedor real.
- `createPayout(request)`: adaptador separado para desembolso, sólo sintético. Las confirmaciones y conciliación externas, cuentas de beneficiarios y un protocolo transaccional de desembolsos reales faltan.
- Nunca seleccionar un candidato comercial basándose en información publicada. Para cada oferta real obtener autorización expresa para jurisdicción/rubro y modelo multi-creador, moneda de cobro y liquidación, método, recurrencia (vs. transferencia única), merchant of record, payout, impuestos/comisiones, costo fijo, reserva, condiciones de alta y contrato.

## Barreras obligatorias antes de conectar cualquier proveedor

- Implementar repositorio duradero **servidor**, con transacciones serializables/bloqueo de filas y claves únicas para orden, (suscripción, ciclo), intento, (proveedor, id de evento), (proveedor, ref de cargo), abono y liberación. Un único intento activo por orden: `creating/open/uncertain/paid`. Registro de movimientos inmutable, reconciliación de abonos agregados, saldo retenido, comisiones y pasivos por creador. Este laboratorio usa almacenamiento en memoria; no verifica concurrencia multi-instancia ni sobrevivencia a reinicio.
- Al reservar intento/pago, guardar intención duradera; ante caída de trabajador no repetir trabajo hasta consultar proveedor por clave/ref idempotente. Especificar webhook real y consulta de estado autenticada para reconciliar; tareas de revisión manual ante contradicción. Reintentar notificaciones fuera de orden sólo después del dato faltante; nunca generar entitlement ni dinero por notificación no validada. 
- Validar autenticación y autorización real del comprador, perfil/edad/consentimiento/moderación aprobados, fuente de precios, beneficiario verificado y estado de suscripción desde servidor. `getOrder` devuelve resumen; `inspectSandboxOrder` sólo diagnóstico interno. No exponer a clientes números contables de otros usuarios.
- Añadir persistencia de reembolsos, chargebacks, monedas y FX/contabilidad fiscal, caducidad/suspensión/cancelación de suscripción, conciliación de liquidación y recuperaciones de payout antes de activación. Las pruebas no modelan el ciclo completo de facturación real recurrente ni el contable/fiscal chileno.
- Confirmar autorización escrita de cada pasarela y condiciones por cuenta, implementar adaptador específico + SDK/endpoints oficiales únicamente tras aprobación, ejecutar pruebas oficiales Sandbox con secretos seguros fuera del repositorio, validación de seguridad y plan de rollback. No hay integración aprobada ni activación actual.

**Alcance:** pruebas aisladas en Node; los adaptadores nunca pueden representar proveedores reales. No se publica una ruta de cobro, no se modifica la rama que usa el sitio y no se ejecuta una compra. Los resultados de la clase no conceden suscripción, ni acceso a media/archivos, ni desembolsos reales.
