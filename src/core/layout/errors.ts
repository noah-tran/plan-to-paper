/** A problem in a template or in what it is rendered with. The message names the template and the field. */
export class TemplateError extends Error {
  constructor(
    readonly templateId: string,
    readonly field: string,
    problem: string,
  ) {
    super(`Template "${templateId}": ${field} ${problem}`);
    this.name = "TemplateError";
  }
}
