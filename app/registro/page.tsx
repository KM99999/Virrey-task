import { redirect } from "next/navigation";

/**
 * Registro público CERRADO (T10). La pantalla «Crear cuenta de estudiante» ya
 * no existe: quien llegue por un enlace antiguo va al inicio de sesión con un
 * aviso de contacto. El middleware hace lo mismo antes de llegar aquí; esta
 * página es la segunda barrera.
 */
export default function PaginaRegistro(): never {
  redirect("/login?aviso=registro-cerrado");
}
