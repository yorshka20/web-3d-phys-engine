/**
 * Values laid over one another, the newest on top: each is lifted again by the function laying
 * it returned, whatever was laid after it, so the states laying them may end in any order.
 */
export class Layers<T> {
  private layers: { value: T }[] = [];

  lay(value: T): () => void {
    const layer = { value };
    this.layers.push(layer);
    return () => {
      const index = this.layers.indexOf(layer);
      if (index >= 0) this.layers.splice(index, 1);
    };
  }

  /** The values laid, newest first. */
  *newestFirst(): IterableIterator<T> {
    for (let i = this.layers.length - 1; i >= 0; i--) yield this.layers[i].value;
  }

  get top(): T | undefined {
    return this.layers[this.layers.length - 1]?.value;
  }

  clear(): void {
    this.layers = [];
  }
}
