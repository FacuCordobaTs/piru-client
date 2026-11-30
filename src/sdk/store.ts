/**
 * Estado del runtime de un sitio: datos de la tienda, carrito, hoja de opciones abierta, campaña y
 * avisos. Un store mínimo (sin dependencias) que los hooks leen con `useSyncExternalStore`.
 */
import { claveLinea, leerLineasGuardadas, sinClave, type DatosTienda, type LineaGuardada } from './datos'
import type { PedidoDemoInfo } from '@/lib/demo'
import type { Campana, EstadoCarga, ItemCarrito, Sitio } from './tipos'

/**
 * El cliente del club en este dispositivo. El celular vive sólo en el runtime (no lo ve el sitio):
 * se guarda en `localStorage` para no pedirlo en cada visita y el saldo se vuelve a consultar.
 */
export type ClientePuntos = { telefono: string; puntos: number | null }

export type ConfigSitio = {
    restauranteId: number
    username: string
    slug: string
    /** `https://api.piru.app/api` */
    api: string
    /** `https://my.piru.app/<username>` */
    tiendaEstandar: string
    /** `?demo`: el sitio corre la demo de prospección sobre su propio diseño (sdk/demo.tsx). */
    demo?: boolean
    preview?: boolean
}

export type EstadoRuntime = {
    sitio: Sitio
    config: ConfigSitio
    estado: EstadoCarga
    datos: DatosTienda | null
    lineas: LineaGuardada[]
    submitting: boolean
    error: string | null
    /** Producto con la hoja de opciones abierta. */
    hoja: number | null
    /** La hoja de opciones está en modo canje (se paga con puntos). */
    hojaCanje: boolean
    cliente: ClientePuntos | null
    consultandoPuntos: boolean
    /** La hoja "Mis puntos" está abierta; `pendiente` es el canje que se suma al identificarse. */
    hojaPuntos: { pendiente: ItemCarrito | null } | null
    /** El checkout incluido en la página está abierto. */
    checkoutAbierto: boolean
    /** La página montó `<PiruCheckout />`: `carrito.checkout()` puede abrirlo en vez de navegar. */
    checkoutMontado: boolean
    campana: Campana | null
    aviso: { texto: string; tono: 'info' | 'ok' | 'error' } | null
    /** El pedido de prueba de la demo (`?demo`): no se crea, se muestra el mensaje de WhatsApp. */
    pedidoDemo: PedidoDemoInfo | null
}

export type Tienda = ReturnType<typeof crearTienda>

const claveCarrito = (username: string, demo: boolean) => `piruCarrito:${username}${demo ? ':demo' : ''}`
const claveCliente = (username: string) => `piruClientePuntos:${username}`

function leerCliente(username: string, preview: boolean, demo: boolean): ClientePuntos | null {
    if (preview || demo) return null
    try {
        const telefono = localStorage.getItem(claveCliente(username))
        return telefono && /^\d{8,15}$/.test(telefono) ? { telefono, puntos: null } : null
    } catch {
        return null
    }
}

function leerCarrito(username: string, preview: boolean, demo: boolean): LineaGuardada[] {
    if (preview) return []
    try {
        return leerLineasGuardadas(JSON.parse(sessionStorage.getItem(claveCarrito(username, demo)) ?? '[]'))
    } catch {
        return []
    }
}

export function crearTienda(config: ConfigSitio) {
    const preview = config.preview === true
    const demo = config.demo === true
    let estado: EstadoRuntime = {
        sitio: {
            slug: config.slug,
            username: config.username,
            restauranteId: config.restauranteId,
            isPreview: preview,
            escenario: null,
        },
        config,
        estado: 'cargando',
        datos: null,
        lineas: leerCarrito(config.username, preview, demo),
        submitting: false,
        error: null,
        hoja: null,
        hojaCanje: false,
        cliente: leerCliente(config.username, preview, demo),
        consultandoPuntos: false,
        hojaPuntos: null,
        checkoutAbierto: false,
        checkoutMontado: false,
        campana: null,
        aviso: null,
        pedidoDemo: null,
    }
    const oyentes = new Set<() => void>()
    let timerAviso: ReturnType<typeof setTimeout> | null = null

    const set = (cambio: Partial<EstadoRuntime>) => {
        estado = { ...estado, ...cambio }
        if ('cliente' in cambio && !preview && !demo) {
            try {
                if (estado.cliente) localStorage.setItem(claveCliente(config.username), estado.cliente.telefono)
                else localStorage.removeItem(claveCliente(config.username))
            } catch {
                /* storage bloqueado: el cliente vive en memoria */
            }
        }
        if ('lineas' in cambio && !preview) {
            try {
                sessionStorage.setItem(
                    claveCarrito(config.username, demo),
                    JSON.stringify(estado.lineas.map(sinClave))
                )
            } catch {
                /* storage bloqueado: el carrito vive en memoria */
            }
        }
        for (const oyente of oyentes) oyente()
    }

    return {
        get: () => estado,
        subscribe(oyente: () => void) {
            oyentes.add(oyente)
            return () => {
                oyentes.delete(oyente)
            }
        },
        set,
        agregarLinea(linea: Omit<LineaGuardada, 'key' | 'cantidad'>, cantidad: number) {
            const key = claveLinea(linea)
            const existente = estado.lineas.find((l) => l.key === key)
            set({
                lineas: existente
                    ? estado.lineas.map((l) => (l.key === key ? { ...l, cantidad: Math.min(99, l.cantidad + cantidad) } : l))
                    : [...estado.lineas, { ...linea, key, cantidad: Math.min(99, cantidad) }],
                error: null,
            })
        },
        avisar(texto: string, tono: 'info' | 'ok' | 'error' = 'info') {
            if (timerAviso) clearTimeout(timerAviso)
            set({ aviso: { texto, tono } })
            timerAviso = setTimeout(() => set({ aviso: null }), 3500)
        },
    }
}
