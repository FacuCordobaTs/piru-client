/**
 * Pedido en grupo en la misma página (docs/PAGINAS_PROPIAS.md, §9.5).
 *
 * El runtime arma la sala sin salir del sitio: crea la sala, deja el link `?grupo=<token>` en la
 * URL de la página para compartir, se conecta al WebSocket de la sala (`/ws/<token>`, el mismo
 * protocolo que la tienda estándar) y el carrito del sitio pasa a ser la parte de cada persona.
 * Quien finaliza completa el `<PiruCheckout />` de la página; el resto confirma su parte y el
 * backend crea un solo pedido cuando confirmaron todos.
 *
 * Qué se guarda: en `sessionStorage` (sólo esta pestaña) el token, el id de participante y el
 * nombre y celular con los que la persona se sumó, para no perder el grupo al recargar o al
 * volver de Mercado Pago. Se borra al salir o cuando el pedido se crea.
 */
import { claveLinea, validarItem, type LineaGuardada, type ProductoBase } from './datos'
import {
    esMio,
    leerConfirmacion,
    leerItemsGrupo,
    leerPedidoGrupo,
    leerPersonas,
    mismaEleccion,
    payloadAgregar,
    payloadDesdeItem,
    soloDigitos,
    TOKEN_GRUPO,
    type ItemGrupo,
    type Participante,
} from './grupoDatos'
import type { EstadoGrupo, Tienda } from './store'
import type { ResultadoAgregar } from './tipos'

type Conexion = {
    ws: WebSocket | null
    /** Se cerró a propósito (salir, pedido creado): no se reconecta. */
    cerrada: boolean
    intentos: number
    reconexion: ReturnType<typeof setTimeout> | null
    /** Mensajes que esperan a que la sala esté lista (`ESTADO_INICIAL`). */
    cola: string[]
    /** Mis ítems, por si la sala se vacía (el servidor se reinició) y hay que volver a cargarlos. */
    respaldo: ItemGrupo[]
    checkout: { resolver: () => void; rechazar: (e: Error) => void } | null
    sondeo: ReturnType<typeof setInterval> | null
    alVolver: (() => void) | null
}

type SesionGuardada = {
    token: string
    clienteId: string
    nombre: string
    telefono: string
    titulo: string | null
    pagador: boolean
    /** Lo que eligió esta persona: si la sala se vació (todos se fueron o se recargó), se vuelve a cargar. */
    items: ItemGrupo[]
}

const conexiones = new WeakMap<Tienda, Conexion>()

function conexionDe(tienda: Tienda): Conexion {
    let c = conexiones.get(tienda)
    if (!c) {
        c = { ws: null, cerrada: false, intentos: 0, reconexion: null, cola: [], respaldo: [], checkout: null, sondeo: null, alVolver: null }
        conexiones.set(tienda, c)
    }
    return c
}

const claveSesion = (tienda: Tienda) => `piruGrupo:${tienda.get().config.username}`

function guardarSesion(tienda: Tienda) {
    const g = tienda.get().grupo
    if (!g) return
    const sesion: SesionGuardada = {
        token: g.token,
        clienteId: g.clienteId,
        nombre: g.nombre,
        telefono: g.telefono,
        titulo: g.titulo,
        pagador: g.pagador,
        items: conexionDe(tienda).respaldo,
    }
    try {
        sessionStorage.setItem(claveSesion(tienda), JSON.stringify(sesion))
    } catch {
        /* storage bloqueado: el grupo vive en memoria */
    }
}

function leerSesion(tienda: Tienda): SesionGuardada | null {
    try {
        const s = JSON.parse(sessionStorage.getItem(claveSesion(tienda)) ?? 'null') as Partial<SesionGuardada> | null
        if (!s || typeof s.token !== 'string' || !TOKEN_GRUPO.test(s.token)) return null
        if (typeof s.clienteId !== 'string' || typeof s.nombre !== 'string' || !s.nombre.trim()) return null
        return {
            token: s.token,
            clienteId: s.clienteId,
            nombre: s.nombre,
            telefono: typeof s.telefono === 'string' ? s.telefono : '',
            titulo: typeof s.titulo === 'string' ? s.titulo : null,
            pagador: s.pagador === true,
            items: leerItemsGrupo(s.items),
        }
    } catch {
        return null
    }
}

function borrarSesion(tienda: Tienda) {
    try {
        sessionStorage.removeItem(claveSesion(tienda))
    } catch {
        /* storage bloqueado */
    }
}

/** Deja (o saca) `?grupo=<token>` en la URL sin navegar ni tocar el estado del router del sitio. */
function marcarUrl(token: string | null) {
    try {
        const url = new URL(window.location.href)
        if (token) url.searchParams.set('grupo', token)
        else url.searchParams.delete('grupo')
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    } catch {
        /* sin history (navegador muy viejo): el grupo sigue en memoria */
    }
}

function urlSocket(api: string, token: string): string {
    const u = new URL(api)
    return `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}/ws/${encodeURIComponent(token)}`
}

const nuevoId = () =>
    `cliente-${Date.now()}-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)}`

export const yoEn = (g: EstadoGrupo): Participante => ({ nombre: g.nombre, telefono: g.telefono })

export function misItems(g: EstadoGrupo): ItemGrupo[] {
    const yo = yoEn(g)
    return g.items.filter((i) => esMio(i, yo))
}

/** Hay un pedido en grupo en curso: el carrito del sitio es la parte de esta persona. */
export const grupoActivo = (g: EstadoGrupo | null): g is EstadoGrupo => !!g && !g.pedido

function actualizar(tienda: Tienda, cambio: Partial<EstadoGrupo>) {
    const g = tienda.get().grupo
    if (g) tienda.set({ grupo: { ...g, ...cambio } })
}

function enviar(tienda: Tienda, type: string, payload: Record<string, unknown>) {
    const c = conexionDe(tienda)
    const mensaje = JSON.stringify({ type, payload })
    if (c.ws?.readyState === WebSocket.OPEN && tienda.get().grupo?.unido) c.ws.send(mensaje)
    else {
        c.cola.push(mensaje)
        conectar(tienda)
    }
}

function vaciarCola(c: Conexion) {
    if (c.ws?.readyState !== WebSocket.OPEN) return
    const pendientes = c.cola
    c.cola = []
    for (const m of pendientes) c.ws.send(m)
}

function programarReconexion(tienda: Tienda) {
    const c = conexionDe(tienda)
    if (c.reconexion || c.cerrada) return
    const espera = Math.min(10_000, 800 * 2 ** c.intentos)
    c.intentos++
    c.reconexion = setTimeout(() => {
        c.reconexion = null
        conectar(tienda)
    }, espera)
}

function conectar(tienda: Tienda) {
    const c = conexionDe(tienda)
    const g = tienda.get().grupo
    if (!grupoActivo(g) || c.cerrada) return
    if (c.ws && (c.ws.readyState === WebSocket.OPEN || c.ws.readyState === WebSocket.CONNECTING)) return
    if (c.reconexion) {
        clearTimeout(c.reconexion)
        c.reconexion = null
    }
    let ws: WebSocket
    try {
        ws = new WebSocket(urlSocket(tienda.get().config.api, g.token))
    } catch {
        programarReconexion(tienda)
        return
    }
    c.ws = ws
    // Al volver a la pestaña (el celular suspende los sockets), se reconecta enseguida.
    if (!c.alVolver) {
        c.alVolver = () => {
            if (document.visibilityState !== 'visible') return
            const actual = conexionDe(tienda)
            if (!actual.ws || actual.ws.readyState === WebSocket.CLOSED) {
                actual.intentos = 0
                conectar(tienda)
            }
        }
        document.addEventListener('visibilitychange', c.alVolver)
    }
    ws.onopen = () => {
        if (c.ws !== ws) return
        c.intentos = 0
        const actual = tienda.get().grupo
        if (!actual) return ws.close(1000)
        actualizar(tienda, { conexion: 'conectado' })
        ws.send(
            JSON.stringify({
                type: 'CLIENTE_CONECTADO',
                payload: { clienteId: actual.clienteId, nombre: actual.nombre, telefono: actual.telefono || undefined },
            })
        )
    }
    ws.onmessage = (evento) => {
        if (c.ws !== ws) return
        try {
            manejar(tienda, JSON.parse(String(evento.data)) as { type?: string; payload?: Record<string, unknown> })
        } catch {
            /* mensaje ilegible: se ignora */
        }
    }
    ws.onclose = (evento) => {
        if (c.ws !== ws) return
        c.ws = null
        const actual = tienda.get().grupo
        if (!grupoActivo(actual) || c.cerrada) return
        c.checkout?.rechazar(new Error('Se cortó la conexión con el grupo. Probá de nuevo.'))
        // 1008: la sala no existe o no es de este local.
        if (evento.code === 1008) {
            grupoNoDisponible(tienda)
            return
        }
        actualizar(tienda, { conexion: 'reconectando', unido: false })
        programarReconexion(tienda)
    }
}

function manejar(tienda: Tienda, data: { type?: string; payload?: Record<string, unknown> }) {
    const c = conexionDe(tienda)
    const g = tienda.get().grupo
    if (!g) return
    const p = data.payload ?? {}
    switch (data.type) {
        case 'ESTADO_INICIAL': {
            const items = leerItemsGrupo(p.items)
            // La sala vive en memoria del servidor: si se vació (reinicio) y yo tenía cosas, las
            // vuelvo a cargar. Cada participante recarga lo suyo.
            if (items.length === 0 && c.respaldo.length > 0) {
                const yo = yoEn(g)
                c.cola.unshift(...c.respaldo.map((i) => JSON.stringify({ type: 'AGREGAR_ITEM', payload: payloadDesdeItem(i, yo) })))
            }
            actualizar(tienda, { items, personas: leerPersonas(p.clientes), unido: true, conexion: 'conectado' })
            vaciarCola(c)
            break
        }
        case 'CLIENTE_UNIDO':
        case 'CLIENTE_DESCONECTADO':
            actualizar(tienda, { personas: leerPersonas(p.clientes) })
            break
        case 'PEDIDO_ACTUALIZADO':
        case 'ITEM_AGREGADO':
        case 'ITEM_ELIMINADO':
        case 'CANTIDAD_ACTUALIZADA': {
            if (!Array.isArray(p.items)) break
            const items = leerItemsGrupo(p.items)
            actualizar(tienda, { items })
            const actual = tienda.get().grupo
            if (actual) {
                c.respaldo = misItems(actual)
                guardarSesion(tienda)
            }
            const [nuevo] = leerItemsGrupo(p.nuevoItem ? [p.nuevoItem] : [])
            if (nuevo && !esMio(nuevo, yoEn(g)))
                tienda.avisar(`${nuevo.clienteNombre} sumó ${nuevo.nombreProducto} al pedido`)
            break
        }
        case 'CONFIRMACION_INICIADA':
        case 'CONFIRMACION_ACTUALIZADA': {
            const confirmacion = leerConfirmacion(p.confirmacionGrupal)
            // Si otra persona completó los datos, el pedido lo paga ella.
            const pagador = g.pagador && (!confirmacion || confirmacion.iniciadaPor === g.clienteId)
            actualizar(tienda, { confirmacion, pagador })
            if (pagador !== g.pagador) guardarSesion(tienda)
            iniciarSondeo(tienda)
            break
        }
        case 'CONFIRMACION_CANCELADA': {
            const por = typeof p.canceladoPor === 'string' && p.canceladoPor.trim() ? p.canceladoPor.trim() : 'Alguien'
            actualizar(tienda, { confirmacion: null, cancelada: { por, n: Date.now() } })
            pararSondeo(tienda)
            break
        }
        case 'CHECKOUT_EDITANDO': {
            const editando = p.editandoPor as { clienteId?: string; clienteNombre?: string } | null
            if (c.checkout && editando?.clienteId && editando.clienteId !== g.clienteId)
                c.checkout.rechazar(new Error(`${editando.clienteNombre || 'Otra persona'} está completando los datos del pedido. Esperá un momento.`))
            break
        }
        case 'CHECKOUT_DATOS_ACTUALIZADOS': {
            const datos = p.checkoutData as { trackingClienteId?: string } | null
            if (c.checkout && !p.editandoPor && datos?.trackingClienteId === g.clienteId) c.checkout.resolver()
            break
        }
        case 'SALA_PEDIDO_CREADO':
            recibirPedido(tienda, p)
            break
        case 'ERROR': {
            const texto = typeof p.message === 'string' && p.message.trim() ? p.message.trim() : 'Algo salió mal en el pedido en grupo.'
            // Si ya habían confirmado todos, el backend no pudo crear el pedido (cupón vencido, fuera de
            // zona…): la confirmación terminó y hay que volver a finalizar.
            const fallo = !!g.confirmacion && g.confirmacion.confirmaciones.every((x) => x.confirmado)
            actualizar(tienda, { error: { texto, n: Date.now() }, ...(fallo ? { confirmacion: null } : {}) })
            if (fallo) pararSondeo(tienda)
            // Quien está finalizando lo ve en el checkout; el resto (por ejemplo, un extra que ya no
            // está al agregar), en un aviso.
            if (c.checkout) c.checkout.rechazar(new Error(texto))
            else if (!g.pagador) tienda.avisar(texto, 'error')
            break
        }
    }
}

function recibirPedido(tienda: Tienda, bruto: unknown) {
    const g = tienda.get().grupo
    if (!g || g.pedido) return
    const pedido = leerPedidoGrupo(bruto, g.pagador)
    if (!pedido) return
    const c = conexionDe(tienda)
    pararSondeo(tienda)
    // El pedido ya está creado: la sala queda cerrada para esta pestaña.
    cerrarSocket(c)
    borrarSesion(tienda)
    marcarUrl(null)
    tienda.set({
        grupo: { ...g, pedido: { ...pedido, responsable: g.confirmacion?.iniciadaPorNombre ?? null }, confirmacion: null },
        // Quien pagó sigue en el éxito de su checkout; el resto ve el pedido en el panel.
        ...(g.pagador ? {} : { grupoVista: { tipo: 'panel' as const }, checkoutAbierto: false }),
    })
}

/** Respaldo por si se pierde el `SALA_PEDIDO_CREADO` del socket (por ejemplo, el celular se bloqueó). */
function iniciarSondeo(tienda: Tienda) {
    const c = conexionDe(tienda)
    if (c.sondeo) return
    const { config } = tienda.get()
    const inicio = Date.now()
    c.sondeo = setInterval(async () => {
        const g = tienda.get().grupo
        if (!g || g.pedido || Date.now() - inicio > 5 * 60_000) return pararSondeo(tienda)
        try {
            const res = await fetch(`${config.api}/public/sala/${encodeURIComponent(g.token)}/order-created`)
            const data = (await res.json()) as { success?: boolean; order?: unknown }
            if (data?.success && data.order) recibirPedido(tienda, data.order)
        } catch {
            /* se reintenta */
        }
    }, 2500)
}

function pararSondeo(tienda: Tienda) {
    const c = conexionDe(tienda)
    if (c.sondeo) clearInterval(c.sondeo)
    c.sondeo = null
}

function cerrarSocket(c: Conexion) {
    c.cerrada = true
    if (c.reconexion) clearTimeout(c.reconexion)
    c.reconexion = null
    c.checkout = null
    const ws = c.ws
    c.ws = null
    if (ws && ws.readyState !== WebSocket.CLOSED) ws.close(1000, 'Salir del grupo')
    if (c.alVolver) document.removeEventListener('visibilitychange', c.alVolver)
    c.alVolver = null
}

/** Entra a una sala. Lo que había en el carrito del sitio pasa al pedido del grupo. */
export function entrarAlGrupo(
    tienda: Tienda,
    datos: {
        token: string
        nombre: string
        telefono: string
        titulo: string | null
        clienteId?: string
        pagador?: boolean
        /** Mis ítems de antes de recargar la página. */
        items?: ItemGrupo[]
    }
) {
    const anterior = conexiones.get(tienda)
    if (anterior) {
        cerrarSocket(anterior)
        pararSondeo(tienda)
        conexiones.delete(tienda)
    }
    const estado = tienda.get()
    const grupo: EstadoGrupo = {
        token: datos.token,
        clienteId: datos.clienteId ?? nuevoId(),
        nombre: datos.nombre.trim().slice(0, 60),
        telefono: soloDigitos(datos.telefono),
        titulo: datos.titulo,
        conexion: 'conectando',
        unido: false,
        items: [],
        personas: [],
        confirmacion: null,
        pagador: datos.pagador === true,
        pedido: null,
        error: null,
        cancelada: null,
    }
    const c = conexionDe(tienda)
    c.respaldo = datos.items ?? []
    const productos = estado.datos?.productos ?? []
    const yo = yoEn(grupo)
    // Los canjes se pagan con puntos y la sala no los cobra: quedan en el carrito individual.
    for (const linea of estado.lineas) {
        const producto = productos.find((p) => p.id === linea.productoId)
        if (linea.canje || !producto) continue
        c.cola.push(JSON.stringify({ type: 'AGREGAR_ITEM', payload: payloadAgregar(producto, linea, linea.cantidad, yo) }))
    }
    tienda.set({ grupo, lineas: estado.lineas.filter((l) => l.canje || !productos.some((p) => p.id === l.productoId)) })
    guardarSesion(tienda)
    marcarUrl(grupo.token)
    conectar(tienda)
}

/** Crea la sala del local y entra como la primera persona. Devuelve un error para mostrar, o `null`. */
export async function crearGrupo(tienda: Tienda, nombre: string, telefono: string): Promise<string | null> {
    const { config } = tienda.get()
    try {
        const res = await fetch(`${config.api}/public/sala/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ restauranteId: config.restauranteId, nombreCliente: nombre.trim(), telefono: soloDigitos(telefono) }),
        })
        const data = (await res.json().catch(() => null)) as { success?: boolean; data?: { token?: string } } | null
        const token = data?.data?.token
        if (!res.ok || !data?.success || !token || !TOKEN_GRUPO.test(token)) return 'No pudimos crear el pedido en grupo. Probá de nuevo.'
        entrarAlGrupo(tienda, { token, nombre, telefono, titulo: `Pedido de ${nombre.trim()}` })
        return null
    } catch {
        return 'No pudimos conectarnos. Revisá tu conexión y probá de nuevo.'
    }
}

/** De quién es la sala del link (y que sea de este local). `null` si no existe o es de otro. */
export async function leerInvitacion(tienda: Tienda, token: string): Promise<{ titulo: string | null } | null> {
    const { config } = tienda.get()
    try {
        const res = await fetch(`${config.api}/public/sala/${encodeURIComponent(token)}/info`)
        if (res.status === 404) return null
        const data = (await res.json()) as { success?: boolean; data?: { nombre?: string; restauranteId?: number } }
        if (!data?.success || data.data?.restauranteId !== config.restauranteId) return null
        return { titulo: typeof data.data.nombre === 'string' ? data.data.nombre : null }
    } catch {
        // Sin red no se sabe: se deja intentar y el socket dirá si existe.
        return { titulo: null }
    }
}

/**
 * Al cargar la página: un link `?grupo=<token>` invita a sumarse; si esta pestaña ya estaba en ese
 * grupo (recarga, vuelta de Mercado Pago), se reconecta solo.
 */
export function retomarGrupo(tienda: Tienda) {
    const { sitio, config } = tienda.get()
    if (sitio.isPreview || config.demo === true) return
    const url = new URL(window.location.href)
    const token = url.searchParams.get('grupo')
    const sesion = leerSesion(tienda)
    if (token && !TOKEN_GRUPO.test(token)) {
        marcarUrl(null)
        return
    }
    if (sesion && (!token || sesion.token === token)) {
        entrarAlGrupo(tienda, sesion)
        return
    }
    if (!token) return
    tienda.set({ grupoVista: { tipo: 'unirse', token, titulo: null, estado: 'cargando' } })
    void leerInvitacion(tienda, token).then((info) => {
        const vista = tienda.get().grupoVista
        if (vista?.tipo !== 'unirse' || vista.token !== token) return
        tienda.set({ grupoVista: info ? { ...vista, titulo: info.titulo, estado: 'listo' } : { ...vista, estado: 'no-existe' } })
    })
}

/** Agrega al pedido del grupo. La misma elección suma cantidad en el mismo ítem. */
export function agregarAlGrupo(
    tienda: Tienda,
    producto: ProductoBase,
    linea: Omit<LineaGuardada, 'key' | 'cantidad'>,
    cantidad: number
): ResultadoAgregar {
    const g = tienda.get().grupo
    if (!grupoActivo(g)) return { ok: false, reason: 'unavailable' }
    if (g.confirmacion) {
        tienda.avisar('El grupo está confirmando el pedido: cancelá la confirmación para sumar algo más.', 'error')
        return { ok: false, reason: 'unavailable' }
    }
    const existente = misItems(g).find((i) => mismaEleccion(i, linea))
    if (existente) enviar(tienda, 'ACTUALIZAR_CANTIDAD', { itemId: existente.id, cantidad: Math.min(99, existente.cantidad + cantidad) })
    else enviar(tienda, 'AGREGAR_ITEM', payloadAgregar(producto, linea, cantidad, yoEn(g)))
    return { ok: true }
}

export function cambiarCantidadGrupo(tienda: Tienda, itemId: number, cantidad: number) {
    const g = tienda.get().grupo
    if (!grupoActivo(g) || !misItems(g).some((i) => i.id === itemId)) return
    const n = Math.floor(cantidad)
    if (n <= 0) enviar(tienda, 'ELIMINAR_ITEM', { itemId })
    else enviar(tienda, 'ACTUALIZAR_CANTIDAD', { itemId, cantidad: Math.min(99, n) })
}

/**
 * Guarda los datos de entrega y pago del pedido en la sala (el semáforo de la tienda estándar:
 * tomar la edición, modificar y aceptar). Resuelve cuando la sala tiene los datos de esta persona.
 */
export function enviarCheckoutGrupo(tienda: Tienda, datos: Record<string, unknown>): Promise<void> {
    const g = tienda.get().grupo
    const c = conexionDe(tienda)
    if (!grupoActivo(g) || !g.unido || c.ws?.readyState !== WebSocket.OPEN)
        return Promise.reject(new Error('Estamos conectando con el grupo. Probá en un segundo.'))
    return new Promise((resolver, rechazar) => {
        const terminar = (error?: Error) => {
            clearTimeout(tiempo)
            if (c.checkout === pendiente) c.checkout = null
            if (error) rechazar(error)
            else resolver()
        }
        const pendiente = { resolver: () => terminar(), rechazar: (e: Error) => terminar(e) }
        const tiempo = setTimeout(() => terminar(new Error('No pudimos guardar los datos del pedido. Probá de nuevo.')), 10_000)
        c.checkout?.rechazar(new Error('Reintentando'))
        c.checkout = pendiente
        const quien = { clienteId: g.clienteId, clienteNombre: g.nombre }
        enviar(tienda, 'INICIAR_EDICION_CHECKOUT', quien)
        enviar(tienda, 'MODIFICAR_CHECKOUT', { clienteId: g.clienteId, updates: { ...datos, trackingClienteId: g.clienteId } })
        enviar(tienda, 'ACEPTAR_EDICION_CHECKOUT', quien)
    })
}

/** Quien completó el checkout pide confirmar: cada persona confirma su parte y se crea el pedido. */
export function pedirConfirmacion(tienda: Tienda) {
    const g = tienda.get().grupo
    if (!grupoActivo(g)) return
    actualizar(tienda, { pagador: true, error: null })
    guardarSesion(tienda)
    enviar(tienda, 'INICIAR_CONFIRMACION', { clienteId: g.clienteId, clienteNombre: g.nombre })
    iniciarSondeo(tienda)
}

export function confirmarMiParte(tienda: Tienda) {
    const g = tienda.get().grupo
    if (grupoActivo(g)) enviar(tienda, 'USUARIO_CONFIRMO', { clienteId: g.clienteId })
}

export function cancelarConfirmacion(tienda: Tienda) {
    const g = tienda.get().grupo
    if (!grupoActivo(g)) return
    enviar(tienda, 'USUARIO_CANCELO', { clienteId: g.clienteId, clienteNombre: g.nombre })
    if (g.pagador) {
        actualizar(tienda, { pagador: false })
        guardarSesion(tienda)
    }
}

/** Mis ítems del grupo como líneas del carrito individual (los que siguen en la carta). */
function devolverAlCarrito(tienda: Tienda, items: ItemGrupo[]): LineaGuardada[] {
    const estado = tienda.get()
    const productos = estado.datos?.productos ?? []
    let lineas = estado.lineas
    for (const item of items) {
        const valida = validarItem(productos.find((p) => p.id === item.productoId), {
            productoId: item.productoId,
            ...(item.varianteId ? { varianteId: item.varianteId } : {}),
            ...(item.varianteSecundariaId ? { varianteSecundariaId: item.varianteSecundariaId } : {}),
            ...(item.variantesExtra?.length ? { variantesExtraIds: item.variantesExtra.map((v) => v.id) } : {}),
            agregados: item.agregados.map((a) => a.id),
            ingredientesExcluidos: item.ingredientesExcluidos,
            ...(item.nota ? { nota: item.nota } : {}),
        })
        if (valida.ok) lineas = [...lineas, { ...valida.linea, cantidad: item.cantidad, key: claveLinea(valida.linea) }]
    }
    return normalizarClaves(lineas)
}

/**
 * Sale del grupo. Si el pedido todavía no se creó, lo que eligió esta persona sale del pedido del
 * grupo y vuelve a su carrito, para que pueda pedir por su cuenta.
 */
export function salirDelGrupo(tienda: Tienda) {
    const g = tienda.get().grupo
    const c = conexionDe(tienda)
    let lineas = tienda.get().lineas
    if (grupoActivo(g)) {
        const mios = g.unido ? misItems(g) : c.respaldo
        if (c.ws?.readyState === WebSocket.OPEN && g.unido)
            for (const item of mios) c.ws.send(JSON.stringify({ type: 'ELIMINAR_ITEM', payload: { itemId: item.id } }))
        lineas = devolverAlCarrito(tienda, mios)
    }
    pararSondeo(tienda)
    cerrarSocket(c)
    conexiones.delete(tienda)
    borrarSesion(tienda)
    marcarUrl(null)
    tienda.set({ grupo: null, grupoVista: null, checkoutAbierto: false, lineas })
}

/**
 * La sala ya no existe (o no es de este local): la página vuelve a la compra individual, con lo que
 * esta persona había elegido en su carrito, y se le avisa.
 */
function grupoNoDisponible(tienda: Tienda) {
    const g = tienda.get().grupo
    if (!g) return
    const c = conexionDe(tienda)
    const mios = c.respaldo.length ? c.respaldo : misItems(g)
    const lineas = devolverAlCarrito(tienda, mios)
    pararSondeo(tienda)
    cerrarSocket(c)
    conexiones.delete(tienda)
    borrarSesion(tienda)
    marcarUrl(null)
    tienda.set({
        grupo: null,
        checkoutAbierto: false,
        lineas,
        grupoVista: { tipo: 'unirse', token: g.token, titulo: g.titulo, estado: 'no-existe' },
    })
    if (mios.length) tienda.avisar('Lo que habías elegido quedó en tu carrito.')
}

/** Las líneas que vuelven del grupo se juntan con las iguales del carrito. */
function normalizarClaves(lineas: LineaGuardada[]): LineaGuardada[] {
    const porClave = new Map<string, LineaGuardada>()
    for (const l of lineas) {
        const key = claveLinea(l)
        const previa = porClave.get(key)
        porClave.set(key, previa ? { ...previa, cantidad: Math.min(99, previa.cantidad + l.cantidad) } : { ...l, key })
    }
    return [...porClave.values()]
}

/** Después del pedido: se cierra el éxito y el sitio vuelve a la compra individual. */
export function terminarGrupo(tienda: Tienda) {
    const c = conexiones.get(tienda)
    if (c) {
        pararSondeo(tienda)
        cerrarSocket(c)
        conexiones.delete(tienda)
    }
    borrarSesion(tienda)
    tienda.set({ grupo: null, grupoVista: null })
}

/** Reintenta ya (el botón "Reintentar" de la barra). */
export function reconectarGrupo(tienda: Tienda) {
    const c = conexionDe(tienda)
    c.intentos = 0
    conectar(tienda)
}
