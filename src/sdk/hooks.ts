/**
 * Hooks públicos de `@piru/tienda`. Leen el store del runtime (`PiruSiteRoot`) y le agregan a los
 * datos puros las acciones (`producto.abrir()`, `carrito.add()`, `carrito.checkout()`).
 */
import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'
import { useNavegacionCarta as useNavegacionBase } from '@/features/tienda/compartido/useNavegacionCarta'
import { CLIENTA_DEMO } from '@/lib/demo'
import { obtenerContextoTracking, obtenerSesionTracking, obtenerVisitorId } from '@/lib/tracking'
import {
    claveLinea,
    formatoPesos,
    horariosDe,
    lineasCarrito,
    motivoBloqueo,
    puntosCanjeProducto,
    sinClave,
    validarItem,
    type ProductoBase,
} from './datos'
import type { EstadoRuntime, Tienda } from './store'
import type {
    CarritoApi,
    Carta,
    Checkout,
    Contenido,
    EstadoCampana,
    EstadoLocal,
    Horarios,
    ItemCarrito,
    Links,
    NavegacionCarta,
    PedidoGrupal,
    Producto,
    Puntos,
    ResultadoAgregar,
    Sitio,
} from './tipos'

export const ContextoTienda = createContext<Tienda | null>(null)

export function useTiendaInterna(): Tienda {
    const tienda = useContext(ContextoTienda)
    if (!tienda) throw new Error('Los hooks de @piru/tienda sólo funcionan dentro de la página del sitio')
    return tienda
}

function useEstado<T>(selector: (estado: EstadoRuntime) => T): T {
    const tienda = useTiendaInterna()
    return useSyncExternalStore(tienda.subscribe, () => selector(tienda.get()))
}

/** Agrega las acciones a un producto. Una sola instancia por producto mientras no cambien los datos. */
function conAcciones(tienda: Tienda, base: ProductoBase, puntosActivos: boolean): Producto {
    const canjeable = puntosActivos && base.disponible && puntosCanjeProducto(base) > 0
    return {
        ...base,
        abrir: () => tienda.set({ hoja: base.id, hojaCanje: base.soloCanjePuntos }),
        agregar: (cantidad = 1) => agregarItem(tienda, { productoId: base.id, cantidad }),
        canjeable,
        puntosCanje: (varianteId?: number) => (puntosActivos ? puntosCanjeProducto(base, varianteId) : 0),
        canjear: () => {
            if (canjeable) tienda.set({ hoja: base.id, hojaCanje: true })
        },
    }
}

/** Puntos que ya usan los canjes del pedido. */
export function puntosEnPedido(estado: EstadoRuntime): number {
    const datos = estado.datos
    if (!datos) return 0
    return lineasCarrito(estado.lineas, [...datos.productos, ...datos.canjes], datos.local.sistemaPuntos).reduce((s, l) => s + l.puntos, 0)
}

const formatoPuntos = (n: number) => `${n.toLocaleString('es-AR')} ${n === 1 ? 'punto' : 'puntos'}`

export function agregarItem(tienda: Tienda, item: ItemCarrito): ResultadoAgregar {
    const estado = tienda.get()
    const datos = estado.datos
    const producto = datos?.productos.find((p) => p.id === item.productoId) ?? datos?.canjes.find((p) => p.id === item.productoId)
    const validacion = validarItem(producto, item, datos?.local.sistemaPuntos === true)
    if (!validacion.ok) return validacion
    const cantidad = Math.max(1, Math.min(99, Math.floor(item.cantidad ?? 1)))
    if (validacion.linea.canje && producto) {
        // El canje se paga con el saldo del cliente: sin identificarse, se pide el celular y el
        // canje queda pendiente; se suma solo al confirmar el saldo.
        if (!estado.cliente || estado.cliente.puntos === null) {
            tienda.set({ hojaPuntos: { pendiente: { ...item, cantidad } } })
            return { ok: false, reason: 'identificar' }
        }
        const costo = puntosCanjeProducto(producto, validacion.linea.varianteId) * cantidad
        const libres = estado.cliente.puntos - puntosEnPedido(estado)
        if (costo > libres) {
            tienda.avisar(`Te faltan ${formatoPuntos(costo - Math.max(0, libres))} para este canje.`, 'error')
            return { ok: false, reason: 'sin-puntos' }
        }
    }
    tienda.agregarLinea(validacion.linea, cantidad)
    return { ok: true }
}

/**
 * Consulta el saldo del celular y deja al cliente identificado. En la vista previa y en la demo no
 * hay red: se simula un saldo para poder probar el canje.
 */
export async function consultarPuntos(tienda: Tienda, telefono: string): Promise<number | null> {
    const { config, sitio } = tienda.get()
    const digitos = telefono.replace(/\D/g, '')
    if (digitos.length < 8) return null
    if (sitio.isPreview || config.demo === true) {
        const puntos = sitio.isPreview ? 5000 : CLIENTA_DEMO.puntos
        tienda.set({ cliente: { telefono: digitos, puntos }, consultandoPuntos: false })
        return puntos
    }
    tienda.set({ consultandoPuntos: true })
    try {
        const res = await fetch(`${config.api}/public/restaurante/${config.restauranteId}/cliente/${encodeURIComponent(digitos)}`)
        // 404 = todavía no pidió nunca: arranca con 0 puntos.
        const data = res.ok ? ((await res.json()) as { success?: boolean; data?: { puntos?: unknown } }) : null
        if (!res.ok && res.status !== 404) throw new Error(String(res.status))
        const puntos = data?.success && Number.isFinite(Number(data.data?.puntos)) ? Math.max(0, Math.floor(Number(data.data!.puntos))) : 0
        tienda.set({ cliente: { telefono: digitos, puntos }, consultandoPuntos: false })
        return puntos
    } catch {
        tienda.set({ consultandoPuntos: false })
        return null
    }
}

const productosCache = new WeakMap<object, { secciones: Carta['secciones']; productos: Producto[]; canjes: Producto[]; destacado: Producto | null }>()

export function useSitio(): Sitio {
    return useEstado((e) => e.sitio)
}

export function useLocal(): EstadoLocal {
    const estado = useEstado((e) => e.estado)
    const datos = useEstado((e) => e.datos)
    return useMemo(
        () =>
            estado === 'listo' && datos
                ? { estado: 'listo', local: datos.local }
                : { estado: estado === 'error' ? 'error' : 'cargando', local: null },
        [estado, datos]
    ) as EstadoLocal
}

export function useCarta(): Carta {
    const tienda = useTiendaInterna()
    const datos = useEstado((e) => e.datos)
    return useMemo(() => {
        if (!datos) return { secciones: [], productos: [], canjes: [], destacado: null }
        const enCache = productosCache.get(datos)
        if (enCache) return enCache
        const porId = new Map<number, Producto>()
        const de = (p: ProductoBase) => {
            let producto = porId.get(p.id)
            if (!producto) {
                producto = conAcciones(tienda, p, datos.local.sistemaPuntos)
                porId.set(p.id, producto)
            }
            return producto
        }
        const carta = {
            secciones: datos.secciones.map((s) => ({ id: s.id, nombre: s.nombre, productos: s.productos.map(de) })),
            productos: datos.productos.map(de),
            canjes: datos.canjes.map(de),
            destacado: datos.destacado ? de(datos.destacado) : null,
        }
        productosCache.set(datos, carta)
        return carta
    }, [datos, tienda])
}

const CONTENIDO_VACIO: Contenido = {
    plantilla: 'artesanal',
    frase: null,
    bajada: null,
    portadaUrl: null,
    galeria: [],
    cinta: [],
    historia: null,
    instagram: null,
    whatsapp: null,
    colores: { fondo: null, texto: null, acento: null, superficie: null },
    fuentes: { titulos: null, cuerpo: null },
}

export function useContenido(): Contenido {
    return useEstado((e) => e.datos?.contenido ?? CONTENIDO_VACIO)
}

const HORARIOS_VACIOS: Horarios = {
    abierto: false,
    proximaApertura: null,
    texto: '',
    turnos: [],
    franjas: [],
    permiteProgramados: false,
    soloProgramados: false,
}

export function useHorarios(): Horarios {
    const local = useEstado((e) => e.datos?.local ?? null)
    return useMemo(() => (local ? horariosDe(local) : HORARIOS_VACIOS), [local])
}

export function useCarrito(): CarritoApi {
    const tienda = useTiendaInterna()
    const lineasGuardadas = useEstado((e) => e.lineas)
    const datos = useEstado((e) => e.datos)
    const submitting = useEstado((e) => e.submitting)
    const error = useEstado((e) => e.error)
    return useMemo(() => {
        const productos = datos ? [...datos.productos, ...datos.canjes] : []
        // Sin datos todavía, las líneas guardadas no se dan por inválidas.
        const lineas = datos ? lineasCarrito(lineasGuardadas, productos, datos.local.sistemaPuntos) : []
        const total = lineas.reduce((suma, l) => suma + l.subtotal, 0)
        const puntos = lineas.reduce((suma, l) => suma + l.puntos, 0)
        const blockReason = datos ? motivoBloqueo(lineas, datos.local) : 'empty'
        return {
            add: (item) => agregarItem(tienda, item),
            remove: (productoId, key) =>
                tienda.set({
                    lineas: tienda.get().lineas.filter((l) => (key ? l.key !== key : l.productoId !== productoId)),
                }),
            set: (key, cantidad) => {
                const n = Math.floor(cantidad)
                // Subir la cantidad de un canje usa más puntos: tienen que alcanzar.
                const estado = tienda.get()
                const guardada = estado.lineas.find((l) => l.key === key)
                if (guardada?.canje && n > guardada.cantidad) {
                    const linea = lineas.find((l) => l.key === key)
                    const unidad = linea && guardada.cantidad > 0 ? linea.puntos / guardada.cantidad : 0
                    const libres = (estado.cliente?.puntos ?? 0) - puntosEnPedido(estado)
                    const extra = unidad * (n - guardada.cantidad)
                    if (extra > libres) {
                        tienda.avisar(`Te faltan ${formatoPuntos(extra - Math.max(0, libres))} para otro canje.`, 'error')
                        return
                    }
                }
                tienda.set({
                    lineas:
                        n <= 0
                            ? tienda.get().lineas.filter((l) => l.key !== key)
                            : tienda.get().lineas.map((l) => (l.key === key ? { ...l, cantidad: Math.min(99, n) } : l)),
                })
            },
            quantity: (productoId) =>
                tienda
                    .get()
                    .lineas.filter((l) => l.productoId === productoId)
                    .reduce((suma, l) => suma + l.cantidad, 0),
            clear: () => tienda.set({ lineas: [] }),
            lines: lineas,
            count: lineas.reduce((suma, l) => suma + l.cantidad, 0),
            total: total.toFixed(2),
            puntos,
            totalFormatted: formatoPesos(total),
            canCheckout: blockReason === null && !submitting,
            blockReason,
            submitting,
            error,
            checkout: () => irAlCheckout(tienda),
        }
    }, [tienda, lineasGuardadas, datos, submitting, error])
}

/** Estado del checkout que vive en la página (`<PiruCheckout />`). */
export function useCheckout(): Checkout {
    const tienda = useTiendaInterna()
    const abierto = useEstado((e) => e.checkoutAbierto)
    return useMemo(
        () => ({
            abierto,
            abrir: () => tienda.set({ checkoutAbierto: true, error: null }),
            cerrar: () => tienda.set({ checkoutAbierto: false }),
        }),
        [tienda, abierto]
    )
}

/** `carrito.checkout()`: abre el checkout de la página o, si el diseño no lo incluyó, navega al de Piru. */
export async function irAlCheckout(tienda: Tienda): Promise<void> {
    const estado = tienda.get()
    if (!estado.datos || estado.submitting) return
    const lineas = lineasCarrito(estado.lineas, [...estado.datos.productos, ...estado.datos.canjes], estado.datos.local.sistemaPuntos)
    if (motivoBloqueo(lineas, estado.datos.local) !== null) return
    // Con `<PiruCheckout />` montado, todo el checkout ocurre en esta página: no se navega ni se
    // crea el carrito de handoff. El sitio no ve los datos que se cargan adentro.
    if (estado.checkoutMontado) {
        tienda.set({ checkoutAbierto: true, error: null })
        return
    }
    // En la demo el pedido no se envía. Si la página no incluye `<PiruCheckout />`, no se navega al
    // checkout de plataforma (ahí sí se crearía): se avisa y se sigue recorriendo el sitio.
    if (estado.config.demo === true) {
        tienda.avisar('En la demo el pedido no se envía: se prueba en el checkout de la página.')
        return
    }
    if (estado.sitio.isPreview) {
        tienda.avisar('En la vista previa no se compra: el checkout se abre en el sitio publicado.')
        return
    }
    // El checkout de plataforma no cobra canjes: se canjea sólo con `<PiruCheckout />` en la página.
    if (lineas.some((l) => l.canje)) {
        tienda.avisar('Para canjear puntos, esta página tiene que incluir el checkout de Piru.', 'error')
        return
    }
    const { config } = estado
    tienda.set({ submitting: true, error: null })
    try {
        const tracking = obtenerContextoTracking(config.username)
        const contexto = {
            visitorId: obtenerVisitorId(),
            sesionUuid: obtenerSesionTracking(config.username).sesionUuid,
            ...(tracking?.campaniaSlug ? { campaniaSlug: tracking.campaniaSlug } : {}),
            ...(tracking?.campanaId ? { campanaId: String(tracking.campanaId) } : {}),
            ...(tracking?.codigoPromocional ? { codigoPromocional: tracking.codigoPromocional } : {}),
            ...(tracking?.recetaToken ? { recetaToken: tracking.recetaToken } : {}),
        }
        const res = await fetch(`${config.api}/public/carritos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                restauranteId: config.restauranteId,
                items: estado.lineas.map(sinClave),
                contexto,
                returnUrl: `${window.location.origin}/`,
            }),
        })
        const cuerpo = (await res.json().catch(() => null)) as { id?: string; checkoutUrl?: string; error?: string } | null
        if (!res.ok || !cuerpo?.id) throw new Error(cuerpo?.error || 'No pudimos iniciar el pedido. Probá de nuevo.')
        window.location.assign(
            cuerpo.checkoutUrl ?? `${config.tiendaEstandar}/checkout?carrito=${encodeURIComponent(cuerpo.id)}`
        )
    } catch (e) {
        tienda.set({ submitting: false, error: e instanceof Error ? e.message : 'No pudimos iniciar el pedido.' })
    }
}

export function useCampana(): EstadoCampana | null {
    const campana = useEstado((e) => e.campana)
    const carta = useCarta()
    return useMemo(
        () =>
            campana
                ? { campana, producto: carta.productos.find((p) => p.id === campana.productoId) ?? null }
                : null,
        [campana, carta]
    )
}

export function usePuntos(): Puntos {
    const tienda = useTiendaInterna()
    const local = useEstado((e) => e.datos?.local ?? null)
    const saldo = useEstado((e) => e.cliente?.puntos ?? null)
    const consultando = useEstado((e) => e.consultandoPuntos)
    const enPedido = useEstado(puntosEnPedido)
    return useMemo(() => {
        const habilitado = !!local?.sistemaPuntos
        return {
            habilitado,
            reglas: local?.configuracionPuntos ?? null,
            saldo: habilitado ? saldo : null,
            disponibles: habilitado && saldo !== null ? Math.max(0, saldo - enPedido) : null,
            enPedido,
            consultando,
            identificar: () => {
                if (habilitado) tienda.set({ hojaPuntos: { pendiente: null } })
            },
            olvidar: () =>
                tienda.set({ cliente: null, hojaPuntos: null, lineas: tienda.get().lineas.filter((l) => !l.canje) }),
        }
    }, [tienda, local, saldo, consultando, enPedido])
}

export function linksDe(estado: EstadoRuntime): Links {
    const local = estado.datos?.local
    return {
        tiendaEstandar: estado.config.tiendaEstandar,
        whatsapp: local?.whatsapp ? `https://wa.me/${local.whatsapp.replace(/\D/g, '')}` : null,
        instagram: local?.instagram ? `https://instagram.com/${encodeURIComponent(local.instagram)}` : null,
    }
}

export function useLinks(): Links {
    const tienda = useTiendaInterna()
    const datos = useEstado((e) => e.datos)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return useMemo(() => linksDe(tienda.get()), [tienda, datos])
}

/**
 * Pedir entre varios: la sala la crea la tienda estándar (`/<username>/grupo`), donde también se
 * comparte el link y se cierra el pedido. En la vista previa avisa en vez de salir del editor.
 */
export function usePedidoGrupal(): PedidoGrupal {
    const tienda = useTiendaInterna()
    const estado = useEstado((e) => e.estado)
    const pausado = useEstado((e) => e.datos?.local.pausado ?? false)
    return useMemo(
        () => ({
            disponible: estado === 'listo' && !pausado,
            abrir: () => {
                const { config, sitio } = tienda.get()
                if (sitio.isPreview) {
                    tienda.avisar('En la vista previa no se abre el pedido en grupo. Probalo en tu página publicada.')
                    return
                }
                window.location.assign(`${config.tiendaEstandar.replace(/\/$/, '')}/grupo`)
            },
        }),
        [tienda, estado, pausado]
    )
}

export function useNavegacionCarta(cantidad: number): NavegacionCarta {
    return useNavegacionBase(cantidad)
}

export { claveLinea }
