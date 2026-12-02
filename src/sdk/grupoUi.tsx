/**
 * Lo que se ve del pedido en grupo en la página (`grupo.ts` tiene la lógica). Lo monta siempre
 * `PiruSiteRoot`, así que funciona en cualquier sitio de Páginas sin tocar su código:
 *
 * - la hoja para crear el grupo (`usePedidoGrupal().abrir()`) y la de sumarse desde el link;
 * - el panel del pedido: link para compartir, quiénes están, qué eligió cada uno y "Finalizar";
 * - el aviso para confirmar la parte de cada uno cuando alguien finaliza;
 * - un indicador flotante mientras dura el grupo;
 * - un `<PiruCheckout />` propio si la página no incluyó el suyo.
 *
 * Se viste con la piel del checkout de la página (o con los colores y la letra del sitio) y usa
 * sus mismas clases (`piru-checkout-*`), así se ve como parte del diseño.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, CheckCircle2, Clock, Copy, Link2, Loader2, Minus, Plus, Share2, ShoppingBag, Users, X } from 'lucide-react'
import { formatoPesos } from '@/lib/tienda'
import { CSS_CHECKOUT, pielCheckout } from './checkoutEstilos'
import { PiruCheckout } from './checkout'
import {
    cambiarCantidadGrupo,
    cancelarConfirmacion,
    confirmarMiParte,
    crearGrupo,
    entrarAlGrupo,
    grupoActivo,
    misItems,
    reconectarGrupo,
    retomarGrupo,
    salirDelGrupo,
    terminarGrupo,
    yoEn,
} from './grupo'
import { motivoBloqueo } from './datos'
import { itemsPorPersona, lineasDeGrupo, linkDelGrupo, opcionesDeItem, soloDigitos, totalGrupo } from './grupoDatos'
import { useGrupoInterno, useTiendaInterna } from './hooks'
import type { EstadoRuntime, Tienda, VistaGrupo } from './store'
import type { CheckoutEstilo } from './tipos'

function useRuntime<T>(tienda: Tienda, selector: (e: EstadoRuntime) => T): T {
    const [valor, setValor] = useState(() => selector(tienda.get()))
    useEffect(() => tienda.subscribe(() => setValor(() => selector(tienda.get()))), [tienda]) // eslint-disable-line react-hooks/exhaustive-deps
    return valor
}

const esHex = (v: string | null | undefined): v is string => !!v && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(v)

function mezclar(a: string, b: string, peso: number): string {
    const rgb = (hex: string) => {
        const h = hex.replace('#', '')
        const c = h.length === 3 ? [...h].map((x) => x + x).join('') : h
        return [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16))
    }
    const [x, y] = [rgb(a), rgb(b)]
    return `#${x.map((v, i) => Math.round(v * peso + y[i] * (1 - peso)).toString(16).padStart(2, '0')).join('')}`
}

/** La piel del checkout de la página o, si no tiene, la que sale de los colores y la letra del sitio. */
function usePiel(tienda: Tienda): CheckoutEstilo {
    const propia = useRuntime(tienda, (e) => e.checkoutEstilo)
    const datos = useRuntime(tienda, (e) => e.datos)
    if (propia) return propia
    const colores = datos?.contenido.colores
    const acento = colores?.acento ?? datos?.local.colores.primario ?? undefined
    const superficie = esHex(colores?.superficie) ? colores.superficie : esHex(colores?.fondo) ? colores.fondo : undefined
    const texto = esHex(colores?.texto) ? colores.texto : undefined
    const fuente = datos?.contenido.fuentes.cuerpo
    return {
        acento: esHex(acento) ? acento : undefined,
        superficie,
        texto,
        linea: superficie && texto ? mezclar(texto, superficie, 0.16) : undefined,
        fuente: fuente ? `"${fuente.replace(/"/g, '')}", ui-sans-serif, system-ui, sans-serif` : undefined,
    }
}

const CSS_GRUPO = `
.piru-grupo-barra{position:fixed;right:16px;bottom:calc(88px + env(safe-area-inset-bottom));z-index:2147482990;display:flex;align-items:center;gap:8px;max-width:calc(100vw - 32px);min-height:44px;padding:8px 14px 8px 10px;border:0;border-radius:999px;background:var(--pc-acento);color:var(--pc-acento-texto);font:700 14px/1.2 var(--pc-fuente);box-shadow:0 10px 30px rgba(0,0,0,.28);cursor:pointer;animation:piru-checkout-subir .24s cubic-bezier(.2,.8,.2,1)}
.piru-grupo-barra:focus-visible{outline:2px solid var(--pc-acento);outline-offset:3px}
.piru-grupo-barra-icono{display:grid;place-items:center;width:28px;height:28px;border-radius:999px;background:color-mix(in srgb, var(--pc-acento-texto) 18%, transparent);flex:none}
.piru-grupo-barra small{font-weight:600;opacity:.85}
.piru-grupo-barra[data-estado=reconectando] .piru-grupo-barra-icono{animation:piru-grupo-latir 1.2s ease-in-out infinite}
.piru-grupo-link{display:flex;align-items:center;gap:8px;padding:10px 12px;border:1px dashed var(--pc-linea);border-radius:calc(var(--pc-radio) * .6);font-size:13px;color:var(--pc-suave);min-width:0}
.piru-grupo-link span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.piru-grupo-acciones{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.piru-grupo-personas{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.piru-grupo-personas li{display:inline-flex;align-items:center;gap:6px;padding:5px 10px 5px 5px;border-radius:999px;background:color-mix(in srgb, var(--pc-texto) 6%, var(--pc-superficie));font-size:13px;font-weight:650}
.piru-grupo-inicial{display:grid;place-items:center;width:22px;height:22px;border-radius:999px;background:var(--pc-acento);color:var(--pc-acento-texto);font-size:11px;font-weight:800;text-transform:uppercase}
.piru-grupo-persona{display:flex;flex-direction:column;gap:2px}
.piru-grupo-persona-cabeza{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding-bottom:2px;border-bottom:1px solid var(--pc-linea)}
.piru-grupo-persona-cabeza strong{font-size:14px}
.piru-grupo-persona-cabeza span{font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}
.piru-grupo-cantidad{display:inline-flex;align-items:center;gap:2px;border:1px solid var(--pc-linea);border-radius:999px;flex:none}
.piru-grupo-cantidad button{display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:999px;background:none;color:inherit;cursor:pointer}
.piru-grupo-cantidad button:focus-visible{outline:2px solid var(--pc-acento);outline-offset:1px}
.piru-grupo-cantidad output{min-width:18px;text-align:center;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}
.piru-grupo-pasos{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.piru-grupo-pasos li{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:calc(var(--pc-radio) * .6);background:color-mix(in srgb, var(--pc-texto) 5%, var(--pc-superficie));font-size:14px;font-weight:600}
.piru-grupo-pasos svg{flex:none;color:var(--pc-acento)}
.piru-grupo-centro{text-align:center}
.piru-grupo-pie-botones{display:flex;flex-direction:column;gap:8px}
.piru-grupo-salir{align-self:center;color:var(--pc-suave);font-size:13px}
@keyframes piru-grupo-latir{50%{opacity:.4}}
@media (prefers-reduced-motion:reduce){.piru-grupo-barra,.piru-grupo-barra-icono{animation:none}}
`

/** Diálogo con la piel del checkout: foco adentro, Escape cierra y el fondo no se desplaza. */
function Dialogo({
    titulo,
    piel,
    onCerrar,
    pie,
    children,
}: {
    titulo: string
    piel: CheckoutEstilo
    onCerrar: () => void
    pie?: ReactNode
    children: ReactNode
}) {
    const id = useId()
    const caja = useRef<HTMLElement>(null)
    const cerrarRef = useRef(onCerrar)
    useEffect(() => {
        cerrarRef.current = onCerrar
    })
    useEffect(() => {
        const anterior = document.activeElement as HTMLElement | null
        const scroll = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        const primero = caja.current?.querySelector<HTMLElement>('input:not([disabled])')
        ;(primero ?? caja.current)?.focus()
        const tecla = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault()
                cerrarRef.current()
            }
            if (e.key === 'Tab' && caja.current) {
                const foco = [...caja.current.querySelectorAll<HTMLElement>('button,input,a[href],[tabindex="0"]')].filter((el) => !el.hasAttribute('disabled'))
                if (!foco.length) return
                const [a, b] = [foco[0], foco[foco.length - 1]]
                if (e.shiftKey && document.activeElement === a) {
                    e.preventDefault()
                    b.focus()
                } else if (!e.shiftKey && document.activeElement === b) {
                    e.preventDefault()
                    a.focus()
                }
            }
        }
        window.addEventListener('keydown', tecla)
        return () => {
            window.removeEventListener('keydown', tecla)
            document.body.style.overflow = scroll
            anterior?.focus?.()
        }
    }, [])
    return (
        <div className="piru-checkout-velo" onClick={(e) => e.target === e.currentTarget && onCerrar()}>
            <section className="piru-checkout" data-variante="hoja" style={pielCheckout(piel)} role="dialog" aria-modal="true" aria-labelledby={id} ref={caja} tabIndex={-1}>
                <header className="piru-checkout-cabecera">
                    <h2 id={id} className="piru-checkout-titulo">
                        {titulo}
                    </h2>
                    <button type="button" className="piru-checkout-icono" onClick={onCerrar} aria-label="Cerrar">
                        <X size={20} />
                    </button>
                </header>
                <div className="piru-checkout-cuerpo">{children}</div>
                {pie && <div className="piru-checkout-pie">{pie}</div>}
            </section>
        </div>
    )
}

const PASOS = [
    { Icono: Link2, texto: 'Creás el pedido y compartís el link' },
    { Icono: Users, texto: 'Cada uno elige lo suyo desde su celular' },
    { Icono: ShoppingBag, texto: 'Llega todo junto, en un solo pedido' },
]

/** Nombre y WhatsApp de quien crea o se suma: con eso el local sabe de quién es cada cosa. */
function FormularioPersona({
    tienda,
    textoBoton,
    onEnviar,
    children,
}: {
    tienda: Tienda
    textoBoton: string
    onEnviar: (nombre: string, telefono: string) => Promise<string | null>
    children?: ReactNode
}) {
    const id = useId()
    const [nombre, setNombre] = useState('')
    const [telefono, setTelefono] = useState(() => tienda.get().cliente?.telefono ?? '')
    const [error, setError] = useState<string | null>(null)
    const [enviando, setEnviando] = useState(false)
    const enviar = async () => {
        if (enviando) return
        if (!nombre.trim()) return setError('Escribí tu nombre: así saben qué eligió cada uno.')
        if (soloDigitos(telefono).length < 8) return setError('Ingresá un WhatsApp válido (mínimo 8 números).')
        setEnviando(true)
        setError(null)
        const problema = await onEnviar(nombre.trim(), telefono)
        if (problema) {
            setError(problema)
            setEnviando(false)
        }
    }
    return (
        <section className="piru-checkout-seccion" onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && void enviar()}>
            {children}
            <div className="piru-checkout-campo">
                <label htmlFor={`${id}-nombre`}>Tu nombre</label>
                <input id={`${id}-nombre`} value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="given-name" maxLength={60} placeholder="Cómo te ven los demás" />
            </div>
            <div className="piru-checkout-campo">
                <label htmlFor={`${id}-telefono`}>Tu WhatsApp</label>
                <input
                    id={`${id}-telefono`}
                    type="tel"
                    inputMode="tel"
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    autoComplete="tel"
                    maxLength={30}
                    placeholder="11 2345 6789"
                />
            </div>
            {error && (
                <p className="piru-checkout-aviso" role="alert">
                    <AlertTriangle size={16} aria-hidden /> {error}
                </p>
            )}
            <button type="button" className="piru-checkout-boton" onClick={() => void enviar()} disabled={enviando}>
                {enviando ? <Loader2 className="piru-checkout-spin" size={18} /> : <Users size={18} aria-hidden />}
                {enviando ? 'Un segundo…' : textoBoton}
            </button>
            <p className="piru-checkout-ayuda piru-grupo-centro">Tus datos sólo se usan para este pedido.</p>
        </section>
    )
}

function HojaCrear({ tienda, piel }: { tienda: Tienda; piel: CheckoutEstilo }) {
    const pausado = useRuntime(tienda, (e) => e.datos?.local.pausado ?? false)
    const cerrar = () => tienda.set({ grupoVista: null })
    return (
        <Dialogo titulo="Pedí entre varios" piel={piel} onCerrar={cerrar}>
            <ol className="piru-grupo-pasos">
                {PASOS.map(({ Icono, texto }) => (
                    <li key={texto}>
                        <Icono size={18} aria-hidden />
                        {texto}
                    </li>
                ))}
            </ol>
            {pausado ? (
                <p className="piru-checkout-aviso">
                    <AlertTriangle size={16} aria-hidden /> El local no está tomando pedidos en este momento.
                </p>
            ) : (
                <FormularioPersona
                    tienda={tienda}
                    textoBoton="Crear el pedido en grupo"
                    onEnviar={async (nombre, telefono) => {
                        const error = await crearGrupo(tienda, nombre, telefono)
                        if (!error) tienda.set({ grupoVista: { tipo: 'panel', compartir: true } })
                        return error
                    }}
                />
            )}
        </Dialogo>
    )
}

/** "Pedido de Juan" → "Juan te invitó a pedir juntos". */
function tituloInvitacion(titulo: string | null): string {
    const quien = titulo?.match(/^Pedido de (.+)$/)?.[1]?.trim()
    return quien ? `${quien} te invitó a pedir juntos` : 'Te invitaron a pedir juntos'
}

function HojaUnirse({ tienda, piel, vista }: { tienda: Tienda; piel: CheckoutEstilo; vista: Extract<VistaGrupo, { tipo: 'unirse' }> }) {
    const local = useRuntime(tienda, (e) => e.datos?.local ?? null)
    // Cerrar sin sumarse (o con la sala que ya no existe): se sigue en la página, comprando solo.
    const pedirSolo = () => {
        const url = new URL(window.location.href)
        url.searchParams.delete('grupo')
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
        tienda.set({ grupoVista: null })
    }
    if (vista.estado === 'no-existe')
        return (
            <Dialogo titulo="Pedido en grupo" piel={piel} onCerrar={pedirSolo}>
                <div className="piru-checkout-sin-stock">
                    <Users size={28} aria-hidden />
                    <strong>Este pedido en grupo ya no está disponible</strong>
                    <p>Puede que ya se haya enviado. Podés pedir por tu cuenta o armar uno nuevo.</p>
                    <button type="button" className="piru-checkout-boton" onClick={pedirSolo}>
                        Ver la carta
                    </button>
                </div>
            </Dialogo>
        )
    return (
        <Dialogo titulo={local ? `${local.nombre} · pedido en grupo` : 'Pedido en grupo'} piel={piel} onCerrar={pedirSolo}>
            {vista.estado === 'cargando' ? (
                <p className="piru-checkout-cargando">
                    <Loader2 className="piru-checkout-spin" size={16} /> Buscando el pedido…
                </p>
            ) : (
                <FormularioPersona
                    tienda={tienda}
                    textoBoton="Sumarme al pedido"
                    onEnviar={async (nombre, telefono) => {
                        entrarAlGrupo(tienda, { token: vista.token, nombre, telefono, titulo: vista.titulo })
                        tienda.set({ grupoVista: null })
                        tienda.avisar('¡Listo! Elegí lo tuyo de la carta: se suma al pedido del grupo.', 'ok')
                        return null
                    }}
                >
                    <div className="piru-grupo-centro">
                        <h3 style={{ margin: '4px 0 6px', fontSize: 22, letterSpacing: '-.01em' }}>{tituloInvitacion(vista.titulo)}</h3>
                        <p className="piru-checkout-ayuda">Cada uno elige lo suyo desde su celular y llega todo junto, en un solo pedido.</p>
                    </div>
                </FormularioPersona>
            )}
        </Dialogo>
    )
}

function Compartir({ tienda, token, destacado }: { tienda: Tienda; token: string; destacado: boolean }) {
    const [copiado, setCopiado] = useState(false)
    const local = tienda.get().datos?.local
    const link = linkDelGrupo(window.location.origin, window.location.pathname, token)
    const mensaje = `Armemos un pedido juntos${local ? ` en ${local.nombre}` : ''}: entrá y elegí lo tuyo 👉 ${link}`
    const copiar = async () => {
        try {
            await navigator.clipboard.writeText(link)
            setCopiado(true)
            window.setTimeout(() => setCopiado(false), 2000)
        } catch {
            setCopiado(false)
        }
    }
    const compartir = async () => {
        if (typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: local?.nombre ?? 'Pedido en grupo', text: mensaje })
                return
            } catch (e) {
                if ((e as Error)?.name === 'AbortError') return
            }
        }
        const url = new URL('https://api.whatsapp.com/send')
        url.searchParams.set('text', mensaje)
        window.open(url.toString(), '_blank', 'noopener')
    }
    return (
        <section className="piru-checkout-seccion">
            <h3>{destacado ? 'Invitá a los demás' : 'Link del pedido'}</h3>
            {destacado && <p className="piru-checkout-ayuda">Mandales este link: cada uno abre la página, elige lo suyo y se suma acá.</p>}
            <div className="piru-grupo-link">
                <Link2 size={16} aria-hidden />
                <span>{link.replace(/^https?:\/\//, '')}</span>
            </div>
            <div className="piru-grupo-acciones">
                <button type="button" className="piru-checkout-boton" onClick={() => void compartir()}>
                    <Share2 size={17} aria-hidden /> Compartir
                </button>
                <button type="button" className="piru-checkout-boton secundario" onClick={() => void copiar()}>
                    {copiado ? <Check size={17} aria-hidden /> : <Copy size={17} aria-hidden />} {copiado ? 'Copiado' : 'Copiar link'}
                </button>
            </div>
        </section>
    )
}

function HojaPanel({ tienda, piel, compartir }: { tienda: Tienda; piel: CheckoutEstilo; compartir: boolean }) {
    const grupo = useGrupoInterno()
    const datos = useRuntime(tienda, (e) => e.datos)
    const [saliendo, setSaliendo] = useState(false)
    const cerrar = () => tienda.set({ grupoVista: null })
    if (!grupo) return null
    const yo = yoEn(grupo)

    // El pedido ya salió (para quien no pagó): resumen y listo.
    if (grupo.pedido) {
        const pedido = grupo.pedido
        const volver = () => terminarGrupo(tienda)
        return (
            <Dialogo titulo="Pedido en grupo" piel={piel} onCerrar={volver} pie={<button type="button" className="piru-checkout-boton" onClick={volver}>Volver a la tienda</button>}>
                <div className="piru-checkout-exito">
                    <div className="piru-checkout-exito-icono">
                        <CheckCircle2 size={26} />
                    </div>
                    <h2>¡Pedido enviado!</h2>
                    <p>
                        {datos?.local.nombre ? `${datos.local.nombre} · ` : ''}Pedido #{pedido.pedidoId}
                    </p>
                    <p>
                        {pedido.responsable
                            ? `${pedido.responsable} completó la entrega y se encarga del pago.`
                            : 'Quien finalizó el pedido se encarga de la entrega y el pago.'}
                    </p>
                    <ul className="piru-checkout-lineas">
                        {pedido.items.map((item, i) => (
                            <li key={`${item.nombre}-${i}`}>
                                <div className="piru-checkout-lineas-texto">
                                    <strong>
                                        {item.cantidad}× {item.nombre}
                                    </strong>
                                    <small>{item.clienteNombre}</small>
                                </div>
                                <span className="piru-checkout-lineas-precio">{formatoPesos(item.precio * item.cantidad)}</span>
                            </li>
                        ))}
                    </ul>
                    <div className="piru-checkout-resumen">
                        <div className="piru-checkout-resumen-total">
                            <span>Total</span>
                            <span>{formatoPesos(pedido.total)}</span>
                        </div>
                    </div>
                </div>
            </Dialogo>
        )
    }

    const personas = itemsPorPersona(grupo.items, yo)
    const total = totalGrupo(grupo.items)
    const bloqueo = datos ? motivoBloqueo(lineasDeGrupo(grupo.items, datos.productos), datos.local) : 'empty'
    const otroFinaliza = grupo.confirmacion && grupo.confirmacion.iniciadaPor !== grupo.clienteId ? grupo.confirmacion.iniciadaPorNombre : null
    const finalizar = () => tienda.set({ grupoVista: null, checkoutAbierto: true })
    const textoBloqueo: Record<string, string> = {
        empty: 'Todavía no hay nada elegido',
        closed: 'El local está cerrado ahora',
        paused: 'El local no está tomando pedidos',
        unavailable: 'Hay algo que ya no está disponible',
    }

    const pie = saliendo ? (
        <div className="piru-grupo-pie-botones">
            <p className="piru-checkout-ayuda piru-grupo-centro">Lo que elegiste sale del pedido del grupo y vuelve a tu carrito.</p>
            <button type="button" className="piru-checkout-boton" onClick={() => salirDelGrupo(tienda)}>
                Salir del pedido en grupo
            </button>
            <button type="button" className="piru-checkout-boton secundario" onClick={() => setSaliendo(false)}>
                Me quedo
            </button>
        </div>
    ) : (
        <div className="piru-grupo-pie-botones">
            <div className="piru-checkout-total-pie">
                <span>Total del grupo</span>
                <strong>{formatoPesos(total)}</strong>
            </div>
            <button type="button" className="piru-checkout-boton" onClick={finalizar} disabled={bloqueo !== null || !!otroFinaliza || !grupo.unido}>
                {otroFinaliza ? `${otroFinaliza} está finalizando` : bloqueo ? textoBloqueo[bloqueo] : 'Finalizar pedido'}
            </button>
            <button type="button" className="piru-checkout-boton secundario" onClick={cerrar}>
                {misItems(grupo).length ? 'Seguir eligiendo' : 'Elegir lo mío'}
            </button>
            <button type="button" className="piru-checkout-enlace piru-grupo-salir" onClick={() => setSaliendo(true)}>
                Salir del pedido en grupo
            </button>
        </div>
    )

    return (
        <Dialogo titulo={grupo.titulo ?? 'Pedido en grupo'} piel={piel} onCerrar={cerrar} pie={pie}>
            {grupo.conexion !== 'conectado' || !grupo.unido ? (
                <p className="piru-checkout-aviso info" role="status">
                    <Loader2 className="piru-checkout-spin" size={16} aria-hidden />
                    <span>
                        {grupo.conexion === 'reconectando' ? 'Reconectando con el grupo… ' : 'Conectando con el grupo…'}
                        {grupo.conexion === 'reconectando' && (
                            <button type="button" className="piru-checkout-enlace" onClick={() => reconectarGrupo(tienda)}>
                                Reintentar
                            </button>
                        )}
                    </span>
                </p>
            ) : null}

            <Compartir tienda={tienda} token={grupo.token} destacado={compartir || grupo.items.length === 0} />

            {grupo.personas.length > 0 && (
                <section className="piru-checkout-seccion">
                    <h3>En el grupo</h3>
                    <ul className="piru-grupo-personas">
                        {grupo.personas.map((p) => (
                            <li key={p.id}>
                                <span className="piru-grupo-inicial" aria-hidden>
                                    {p.nombre.slice(0, 1)}
                                </span>
                                {p.id === grupo.clienteId ? `${p.nombre} (vos)` : p.nombre}
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {otroFinaliza && (
                <p className="piru-checkout-aviso info">
                    <Clock size={16} aria-hidden /> {otroFinaliza} está finalizando el pedido. Confirmá tu parte cuando te lo pida.
                </p>
            )}

            <section className="piru-checkout-seccion">
                <h3>El pedido</h3>
                {personas.length === 0 ? (
                    <div className="piru-checkout-sin-stock">
                        <ShoppingBag size={26} aria-hidden />
                        <strong>Todavía nadie eligió nada</strong>
                        <p>Elegí lo tuyo de la carta: se suma acá, a tu nombre.</p>
                    </div>
                ) : (
                    personas.map((persona) => (
                        <div key={persona.nombre + persona.mio} className="piru-grupo-persona">
                            <div className="piru-grupo-persona-cabeza">
                                <strong>{persona.mio ? `${persona.nombre} (vos)` : persona.nombre}</strong>
                                <span>{formatoPesos(persona.total)}</span>
                            </div>
                            <ul className="piru-checkout-lineas">
                                {persona.items.map((item) => {
                                    const opciones = opcionesDeItem(item)
                                    const nombre = datos?.productos.find((p) => p.id === item.productoId)?.nombre ?? item.nombreProducto
                                    return (
                                        <li key={item.id}>
                                            <div className="piru-checkout-lineas-texto">
                                                <strong>
                                                    {persona.mio ? nombre : `${item.cantidad}× ${nombre}`}
                                                </strong>
                                                {opciones.length > 0 && <small>{opciones.join(' · ')}</small>}
                                                <small>{formatoPesos(Number(item.precioUnitario) * item.cantidad)}</small>
                                            </div>
                                            {persona.mio && (
                                                <div className="piru-grupo-cantidad">
                                                    <button
                                                        type="button"
                                                        onClick={() => cambiarCantidadGrupo(tienda, item.id, item.cantidad - 1)}
                                                        aria-label={item.cantidad > 1 ? `Uno menos de ${nombre}` : `Sacar ${nombre}`}
                                                        disabled={!!grupo.confirmacion}
                                                    >
                                                        {item.cantidad > 1 ? <Minus size={15} /> : <X size={15} />}
                                                    </button>
                                                    <output aria-live="polite">{item.cantidad}</output>
                                                    <button
                                                        type="button"
                                                        onClick={() => cambiarCantidadGrupo(tienda, item.id, item.cantidad + 1)}
                                                        aria-label={`Uno más de ${nombre}`}
                                                        disabled={item.cantidad >= 99 || !!grupo.confirmacion}
                                                    >
                                                        <Plus size={15} />
                                                    </button>
                                                </div>
                                            )}
                                        </li>
                                    )
                                })}
                            </ul>
                        </div>
                    ))
                )}
            </section>
        </Dialogo>
    )
}

/** Alguien finalizó: cada uno confirma que ya eligió lo suyo (o cancela para seguir eligiendo). */
function ConfirmarParte({ tienda, piel }: { tienda: Tienda; piel: CheckoutEstilo }) {
    const grupo = useGrupoInterno()
    const [oculto, setOculto] = useState<string | null>(null)
    if (!grupoActivo(grupo) || !grupo.confirmacion || grupo.pagador) return null
    const confirmacion = grupo.confirmacion
    const mia = confirmacion.confirmaciones.find((c) => c.clienteId === grupo.clienteId)
    const clave = `${confirmacion.iniciadaPor}-${mia?.confirmado ? 'si' : 'no'}`
    if (!mia || oculto === clave) return null
    const mios = misItems(grupo)
    const faltan = confirmacion.confirmaciones.filter((c) => !c.confirmado && c.clienteId !== grupo.clienteId).map((c) => c.nombre)
    return (
        <Dialogo
            titulo="Pedido en grupo"
            piel={piel}
            onCerrar={() => setOculto(clave)}
            pie={
                mia.confirmado ? (
                    <button type="button" className="piru-checkout-boton secundario" onClick={() => setOculto(clave)}>
                        Cerrar
                    </button>
                ) : (
                    <div className="piru-grupo-pie-botones">
                        <button type="button" className="piru-checkout-boton" onClick={() => confirmarMiParte(tienda)}>
                            <Check size={18} aria-hidden /> Sí, ya elegí todo
                        </button>
                        <button type="button" className="piru-checkout-boton secundario" onClick={() => cancelarConfirmacion(tienda)}>
                            Todavía no, sigo eligiendo
                        </button>
                    </div>
                )
            }
        >
            <div className="piru-checkout-exito" aria-live="polite">
                <div className="piru-checkout-exito-icono" style={{ color: 'var(--pc-texto)' }}>
                    {mia.confirmado ? <Loader2 className="piru-checkout-spin" size={26} /> : <Users size={26} />}
                </div>
                <h2>{mia.confirmado ? 'Confirmaste tu parte' : `${confirmacion.iniciadaPorNombre} quiere enviar el pedido`}</h2>
                <p>
                    {mia.confirmado
                        ? faltan.length
                            ? `Falta que confirme${faltan.length > 1 ? 'n' : ''} ${faltan.join(', ')}.`
                            : 'Enviando el pedido…'
                        : mios.length
                          ? `Lo tuyo: ${mios.reduce((s, i) => s + i.cantidad, 0)} ${mios.length === 1 && mios[0].cantidad === 1 ? 'producto' : 'productos'} · ${formatoPesos(totalGrupo(mios))}. ¿Ya elegiste todo?`
                          : 'Todavía no elegiste nada. ¿Confirmás igual o querés sumar algo?'}
                </p>
            </div>
        </Dialogo>
    )
}

function BarraGrupo({ tienda, piel }: { tienda: Tienda; piel: CheckoutEstilo }) {
    const grupo = useGrupoInterno()
    if (!grupoActivo(grupo)) return null
    const personas = Math.max(1, grupo.personas.length)
    const total = totalGrupo(grupo.items)
    return (
        <button
            type="button"
            className="piru-grupo-barra"
            style={pielCheckout(piel)}
            data-estado={grupo.conexion}
            onClick={() => tienda.set({ grupoVista: { tipo: 'panel' } })}
            aria-label={`Pedido en grupo: ${personas} ${personas === 1 ? 'persona' : 'personas'}, ${formatoPesos(total)}. Ver el pedido`}
        >
            <span className="piru-grupo-barra-icono" aria-hidden>
                <Users size={16} />
            </span>
            <span>
                {grupo.confirmacion ? 'Confirmando…' : 'Pedido en grupo'} <small>· {personas}</small>
            </span>
            {total > 0 && <small>{formatoPesos(total)}</small>}
        </button>
    )
}

/** Raíz del pedido en grupo: la monta `PiruSiteRoot` en todos los sitios. */
export function PiruGrupo() {
    const tienda = useTiendaInterna()
    const piel = usePiel(tienda)
    const vista = useRuntime(tienda, (e) => e.grupoVista)
    const hayGrupo = useRuntime(tienda, (e) => e.grupo !== null)
    const checkoutMontado = useRuntime(tienda, (e) => e.checkoutMontado)
    const checkoutAbierto = useRuntime(tienda, (e) => e.checkoutAbierto)
    const [listo, setListo] = useState(false)
    // Vuelta de Mercado Pago del pago de un grupo en una página sin checkout propio.
    const [retorno, setRetorno] = useState(() => {
        try {
            return new URL(window.location.href).searchParams.has('piru_pedido')
        } catch {
            return false
        }
    })
    useEffect(() => {
        retomarGrupo(tienda)
        // Un tick después del primer render: si la página trae su `<PiruCheckout />`, ya se registró.
        const tick = window.setTimeout(() => setListo(true), 0)
        // El checkout de la vuelta de Mercado Pago se cierra: ya no hace falta el propio.
        let antes = tienda.get().checkoutAbierto
        const desuscribir = tienda.subscribe(() => {
            const ahora = tienda.get().checkoutAbierto
            if (antes && !ahora) setRetorno(false)
            antes = ahora
        })
        return () => {
            window.clearTimeout(tick)
            desuscribir()
        }
    }, [tienda])

    const checkoutPropio = listo && !checkoutMontado && (hayGrupo || retorno)
    // Sin grupo ni hojas abiertas no se agrega nada al DOM del sitio.
    if (!hayGrupo && !vista && !checkoutPropio) return null

    return (
        <>
            <style>{CSS_CHECKOUT + CSS_GRUPO}</style>
            {!vista && !checkoutAbierto && <BarraGrupo tienda={tienda} piel={piel} />}
            {vista?.tipo === 'crear' && <HojaCrear tienda={tienda} piel={piel} />}
            {vista?.tipo === 'unirse' && <HojaUnirse tienda={tienda} piel={piel} vista={vista} />}
            {vista?.tipo === 'panel' && <HojaPanel tienda={tienda} piel={piel} compartir={vista.compartir === true} />}
            {checkoutPropio && <PiruCheckout interno variante="pasos" estilo={piel} />}
            {/* Último: si alguien finaliza mientras otro mira el panel o la carta, queda arriba. */}
            <ConfirmarParte tienda={tienda} piel={piel} />
        </>
    )
}
