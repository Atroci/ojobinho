import { tipoContrato } from "../../lib/careerops/text.mjs";
import { adaptadorManual } from "./_manual.mjs";

const base = adaptadorManual("indeed");

function remotoDe(vaga) {
  if (vaga.remote === true || vaga.remote === 1) return true;
  if (vaga.remote === false || vaga.remote === 0) return false;
  const texto = `${vaga.location ?? ""} ${vaga.title ?? ""}`;
  return /\b(remote|remoto|home office|teletrabalho|work from home|anywhere|worldwide)\b/i.test(texto);
}

function tipoDe(vaga) {
  if (typeof vaga.employment_type !== "string") return null;
  const texto = vaga.employment_type.trim();
  if (!texto) return null;
  return tipoContrato(texto) ?? texto;
}

export default {
  ...base,
  profile: ["emprego", "freelance"],
  normalize(vaga) {
    const normal = base.normalize(vaga);
    if (!normal) return null;
    return {
      ...normal,
      employment_type: tipoDe(vaga),
      remote: remotoDe(vaga),
    };
  },
};
