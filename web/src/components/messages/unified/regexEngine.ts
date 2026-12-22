/** Compiles an expression into a test; throws when the expression is not valid. */
export type RegexCompiler = (source: string) => (text: string) => boolean

let loading: Promise<RegexCompiler> | null = null

/**
 * Loads RE2 for the browser. It takes the expressions the history search takes on the server, and its time grows with the
 * length of the text, whatever the expression. The RegExp of JavaScript can take exponential time and freeze the page.
 */
export function loadRegexCompiler(): Promise<RegexCompiler> {
  loading ??= import('re2js').then(
    ({ RE2JS }) =>
      (source) => {
        const pattern = RE2JS.compile(source)
        return (text) => pattern.matcher(text).find()
      },
  )
  loading.catch(() => {
    loading = null
  })
  return loading
}
