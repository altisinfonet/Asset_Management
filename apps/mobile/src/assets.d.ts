// Images imported from the app's assets: Metro turns each into an asset id for <Image source>.
declare module '*.png' {
  const asset: number;
  export default asset;
}
