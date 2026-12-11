/**
 * Barra fija abajo con el botón de registrar: en un formulario largo (10 sabores, postres…) el botón siempre está a
 * mano, sin bajar hasta el final. Va pegada al borde inferior de la pantalla (respeta la barra del sistema del
 * celular) y deja ver un resumen de lo que se va a registrar.
 */
export default function BarraRegistrar({ deshabilitado, texto, resumen, destino, onClick }) {
  return (
    <div className="sticky bottom-[var(--nav-inferior,0px)] z-20 -mx-4 border-t border-borde bg-crema/95 px-4 pb-3 md:pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur sm:-mx-6 sm:px-6 xl:-mx-10 xl:px-10">
      {destino && <p className="mb-1 text-center text-xs font-semibold text-acento-oscuro">{destino}</p>}
      {resumen && (
        <p className="mb-2 text-center text-xs text-gris" aria-live="polite">
          {resumen}
        </p>
      )}
      <button
        type={onClick ? 'button' : 'submit'}
        onClick={onClick}
        disabled={deshabilitado}
        className="mx-auto block h-12 w-full max-w-xl rounded-xl bg-tinta text-base font-semibold text-white transition-opacity disabled:opacity-40"
      >
        {texto}
      </button>
    </div>
  )
}
