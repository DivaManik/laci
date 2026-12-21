/** Where the Laci logo in a page header leads. Pay page: the landing page for a payer, the dashboard once a merchant session is known (until then "/", so a payer never sees a flash). Login: the landing page. Every other app page: the dashboard. */
export function brandHref(route: string, session: "loading" | "out" | "in"): "/" | "/dashboard" {
  if (route === "pay") return session === "in" ? "/dashboard" : "/";
  if (route === "login") return "/";
  return "/dashboard";
}
