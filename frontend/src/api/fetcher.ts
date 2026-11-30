// Used by every generated API function (see orval.config.ts).

/** An error response from the API. `code` is the backend's machine-readable error code
 *  (e.g. "customer_name_taken"), translated in the UI via `errors.<code>`. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly body: unknown

  constructor(status: number, body: unknown) {
    const code = errorCode(body)
    super(code ?? `HTTP ${status}`)
    this.name = "ApiError"
    this.status = status
    this.code = code
    this.body = body
  }
}

function errorCode(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("detail" in body))
    return undefined
  const { detail } = body
  if (typeof detail === "object" && detail !== null && "code" in detail) {
    return typeof detail.code === "string" ? detail.code : undefined
  }
  return undefined
}

async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      ...options,
      headers: { Accept: "application/json", ...options.headers },
      credentials: "same-origin",
    })
  } catch {
    // fetch only rejects when the server can't be reached at all.
    throw new ApiError(0, { detail: { code: "network" } })
  }
  const body = await parseBody(response)
  if (!response.ok) throw new ApiError(response.status, body)
  return body as T
}

// orval uses these to type errors and request bodies in the generated hooks.
export type ErrorType<_Error> = ApiError
export type BodyType<Body> = Body
