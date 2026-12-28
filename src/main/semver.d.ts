declare module "semver" {
  const semver: {
    valid(version: string): string | null;
    gt(a: string, b: string): boolean;
    rcompare(a: string, b: string): number;
  };
  export default semver;
}
