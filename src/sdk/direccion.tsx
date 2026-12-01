/**
 * Buscador de dirección del checkout de Páginas.
 *
 * Hace lo mismo que el `AddressAutocomplete` de las tiendas propias (alfajor, chemilanesa,
 * juancho): el cliente escribe, aparecen sugerencias, elige una y queda confirmada con su mapa.
 * La diferencia es por dónde pasa: el sitio no puede cargar Google Maps (CSP), así que las
 * sugerencias y las coordenadas las da la API de Piru (`/direcciones` y `/direcciones/elegir`).
 * El mapa es un embed de Google Maps, que la CSP del sitio permite en `frame-src`.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, Loader2, MapPin, Search, X } from 'lucide-react'

export type DireccionElegida = { direccion: string; lat: number; lng: number }

type Sugerencia = {
    id: string
    principal: string
    secundario: string
    ubicacion?: DireccionElegida
}

type Props = {
    api: string
    restauranteId: number
    /** Texto actual (lo que escribió o la dirección elegida). */
    valor: string
    /** Hay coordenadas: la dirección salió de la lista. */
    confirmada: boolean
    /** Cada tecla: borra las coordenadas anteriores. */
    onEscribir: (texto: string) => void
    onElegir: (elegida: DireccionElegida) => void
    /** Vista previa del editor: no consulta la API. */
    preview?: boolean
    inputId?: string
    autoFocus?: boolean
}

function nuevaSesion() {
    try {
        return crypto.randomUUID()
    } catch {
        return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
    }
}

/** El backend no tiene `/direcciones` (versión anterior): no se vuelve a probar en esta visita. */
let backendSinSugerencias = false

/** Respaldo con el `geocodificar` de siempre: una sola sugerencia, ya ubicada. */
async function sugerenciaGeocodificada(
    api: string,
    restauranteId: number,
    texto: string,
    signal: AbortSignal
): Promise<{ lista: Sugerencia[] | null; mensaje: string | null }> {
    if (texto.length < 5) return { lista: [], mensaje: null }
    const res = await fetch(`${api}/public/restaurante/${restauranteId}/geocodificar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direccion: texto }),
        signal,
    })
    const data = await res.json().catch(() => null)
    if (!data?.success || !data.data) return { lista: [], mensaje: null }
    const direccion = String(data.data.direccion ?? texto)
    const [principal, ...resto] = direccion.split(',').map((p: string) => p.trim())
    return {
        lista: [
            {
                id: 'g:0',
                principal: principal || direccion,
                secundario: resto.join(', '),
                ubicacion: { direccion, lat: Number(data.data.lat), lng: Number(data.data.lng) },
            },
        ],
        mensaje: null,
    }
}

export function BuscadorDireccion({
    api,
    restauranteId,
    valor,
    confirmada,
    onEscribir,
    onElegir,
    preview = false,
    inputId,
    autoFocus,
}: Props) {
    const listaId = useId()
    const input = useRef<HTMLInputElement>(null)
    const sesion = useRef(nuevaSesion())
    const [sugerencias, setSugerencias] = useState<Sugerencia[]>([])
    const [buscando, setBuscando] = useState(false)
    const [ubicando, setUbicando] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [abierta, setAbierta] = useState(false)
    const [activa, setActiva] = useState(-1)
    const [enfocado, setEnfocado] = useState(false)
    const [tocado, setTocado] = useState(false)

    const texto = valor.trim()

    // Sugerencias mientras escribe: con pausa, y cancelando la búsqueda anterior.
    useEffect(() => {
        if (preview || confirmada || !abierta || texto.length < 3) {
            setSugerencias([])
            setBuscando(false)
            return
        }
        const controlador = new AbortController()
        setBuscando(true)
        const timer = window.setTimeout(async () => {
            try {
                let lista: Sugerencia[] | null = null
                let mensaje: string | null = null
                if (!backendSinSugerencias) {
                    const qs = new URLSearchParams({ q: texto, sesion: sesion.current })
                    // Un backend anterior no tiene sugerencias (404, o 403 sin CORS desde un sitio,
                    // que el navegador entrega como error de red): se pasa a geocodificar lo escrito.
                    const res = await fetch(`${api}/public/restaurante/${restauranteId}/direcciones?${qs}`, {
                        signal: controlador.signal,
                    }).catch((e) => {
                        if (controlador.signal.aborted) throw e
                        return null
                    })
                    if (!res || res.status === 404 || res.status === 403) backendSinSugerencias = true
                    else {
                        const data = await res.json().catch(() => null)
                        if (data?.success && Array.isArray(data.data)) lista = data.data as Sugerencia[]
                        else mensaje = data?.message || 'No pudimos buscar la dirección. Probá de nuevo.'
                    }
                }
                if (backendSinSugerencias && lista === null && mensaje === null) {
                    const r = await sugerenciaGeocodificada(api, restauranteId, texto, controlador.signal)
                    lista = r.lista
                    mensaje = r.mensaje
                }
                if (controlador.signal.aborted) return
                setSugerencias(lista ?? [])
                setError(lista ? null : mensaje)
                setActiva(-1)
            } catch {
                if (!controlador.signal.aborted) setError('No pudimos buscar la dirección. Revisá tu conexión.')
            } finally {
                if (!controlador.signal.aborted) setBuscando(false)
            }
        }, backendSinSugerencias ? 700 : 280)
        return () => {
            controlador.abort()
            window.clearTimeout(timer)
        }
    }, [texto, confirmada, abierta, preview, api, restauranteId])

    async function elegir(s: Sugerencia) {
        setAbierta(false)
        setSugerencias([])
        setError(null)
        if (s.ubicacion) {
            onElegir(s.ubicacion)
            sesion.current = nuevaSesion()
            return
        }
        setUbicando(s.id)
        try {
            const res = await fetch(`${api}/public/restaurante/${restauranteId}/direcciones/elegir`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: s.id,
                    sesion: sesion.current,
                    texto: [s.principal, s.secundario].filter(Boolean).join(', '),
                }),
            })
            const data = await res.json().catch(() => null)
            if (data?.success && data.data && Number.isFinite(Number(data.data.lat))) {
                onElegir({ direccion: String(data.data.direccion), lat: Number(data.data.lat), lng: Number(data.data.lng) })
            } else {
                setError(data?.message || 'No pudimos ubicar esa dirección. Elegí otra.')
                setAbierta(true)
            }
        } catch {
            setError('No pudimos ubicar esa dirección. Revisá tu conexión.')
        } finally {
            setUbicando(null)
            // Google cobra la búsqueda por sesión: termina al elegir.
            sesion.current = nuevaSesion()
        }
    }

    function tecla(e: KeyboardEvent<HTMLInputElement>) {
        if (!sugerencias.length) return
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            setAbierta(true)
            setActiva((i) => (i + 1) % sugerencias.length)
        } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActiva((i) => (i <= 0 ? sugerencias.length - 1 : i - 1))
        } else if (e.key === 'Enter' && activa >= 0) {
            e.preventDefault()
            void elegir(sugerencias[activa])
        } else if (e.key === 'Escape' && abierta) {
            e.stopPropagation()
            setAbierta(false)
        }
    }

    function limpiar() {
        onEscribir('')
        setSugerencias([])
        setError(null)
        setTocado(false)
        setAbierta(true)
        input.current?.focus()
    }

    const mostrarLista = abierta && !confirmada && texto.length >= 3 && (sugerencias.length > 0 || buscando)
    const sinResultados = abierta && !confirmada && !buscando && !error && texto.length >= 5 && sugerencias.length === 0
    const faltaElegir = tocado && !enfocado && !confirmada && texto.length >= 3 && !ubicando && !preview

    return (
        <div className="piru-direccion" data-confirmada={confirmada || undefined}>
            <div className="piru-direccion-caja" data-foco={enfocado || undefined}>
                {ubicando ? (
                    <Loader2 className="piru-checkout-spin piru-direccion-icono" size={18} aria-hidden />
                ) : confirmada ? (
                    <MapPin className="piru-direccion-icono ok" size={18} aria-hidden />
                ) : (
                    <Search className="piru-direccion-icono" size={18} aria-hidden />
                )}
                <input
                    ref={input}
                    id={inputId}
                    value={valor}
                    onChange={(e) => {
                        onEscribir(e.target.value)
                        setAbierta(true)
                        setTocado(true)
                        setError(null)
                    }}
                    onFocus={() => {
                        setEnfocado(true)
                        setAbierta(true)
                    }}
                    // La lista se cierra un instante después: el toque en una sugerencia llega primero.
                    onBlur={() => {
                        setEnfocado(false)
                        window.setTimeout(() => setAbierta(false), 150)
                    }}
                    onKeyDown={tecla}
                    placeholder="Escribí calle y número"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    maxLength={200}
                    autoFocus={autoFocus}
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={mostrarLista}
                    aria-controls={listaId}
                    aria-activedescendant={activa >= 0 ? `${listaId}-${activa}` : undefined}
                    aria-invalid={faltaElegir || undefined}
                />
                {buscando && !ubicando && <Loader2 className="piru-checkout-spin piru-direccion-icono" size={16} aria-hidden />}
                {valor && !ubicando && (
                    <button type="button" className="piru-direccion-limpiar" onClick={limpiar} aria-label="Borrar dirección">
                        <X size={15} aria-hidden />
                    </button>
                )}
            </div>

            {mostrarLista && (
                <ul className="piru-direccion-lista" id={listaId} role="listbox" aria-label="Direcciones sugeridas">
                    {sugerencias.map((s, i) => (
                        <li
                            key={s.id}
                            id={`${listaId}-${i}`}
                            role="option"
                            aria-selected={i === activa}
                            // mousedown en vez de click: así el blur del input no cierra la lista antes.
                            onMouseDown={(e) => {
                                e.preventDefault()
                                void elegir(s)
                            }}
                            onMouseEnter={() => setActiva(i)}
                        >
                            <MapPin size={16} aria-hidden />
                            <span>
                                <strong>{s.principal}</strong>
                                {s.secundario && <small>{s.secundario}</small>}
                            </span>
                        </li>
                    ))}
                    {buscando && sugerencias.length === 0 && (
                        <li className="piru-direccion-cargando" aria-disabled>
                            <Loader2 className="piru-checkout-spin" size={14} aria-hidden /> Buscando…
                        </li>
                    )}
                </ul>
            )}

            {enfocado && !valor && !preview && <p className="piru-checkout-ayuda">Escribí tu calle y número para ver sugerencias.</p>}
            {sinResultados && (
                <p className="piru-checkout-ayuda">No encontramos esa dirección. Probá con calle y número, sin piso ni depto.</p>
            )}
            {error && (
                <p className="piru-direccion-error" role="alert">
                    {error}
                </p>
            )}
            {faltaElegir && !error && !mostrarLista && (
                <p className="piru-direccion-error" role="alert">
                    Elegí tu dirección de la lista para calcular el envío.
                </p>
            )}
            {confirmada && (
                <p className="piru-direccion-ok">
                    <Check size={14} aria-hidden /> Dirección confirmada
                </p>
            )}
            {preview && (
                <p className="piru-checkout-preview">
                    En la vista previa no se buscan direcciones; en el sitio publicado aparecen sugerencias y se calcula el envío.
                </p>
            )}
        </div>
    )
}

/** Mapa chico, sin interacción, centrado en el punto elegido con un pin propio encima. */
export function MapaDireccion({ lat, lng }: { lat: number; lng: number }) {
    const src = `https://maps.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}&z=16&hl=es&output=embed`
    return (
        <div className="piru-direccion-mapa">
            <iframe src={src} title="Ubicación de la entrega" loading="lazy" referrerPolicy="no-referrer-when-downgrade" tabIndex={-1} />
            <span className="piru-direccion-pin" aria-hidden>
                <MapPin size={30} strokeWidth={2.2} />
            </span>
        </div>
    )
}
