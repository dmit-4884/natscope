/** Whether the record itself holds the key; `in` and a plain read also find what every object inherits, such as `constructor`. */
export function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}
