// The one error type of the planner model: bad dates, bad ranges, bad requests and broken links.

export class PlannerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlannerError";
  }
}
