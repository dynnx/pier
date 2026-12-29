import { makeSound, type ReadingSound } from "./make";

self.onmessage = ({ data }: MessageEvent<ReadingSound>) => {
  const layers = makeSound(data);
  self.postMessage(layers, { transfer: layers.flat().map((part) => part.buffer) });
};
