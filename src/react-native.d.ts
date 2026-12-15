// The slice of react-native's API that src/index.ts uses. react-native is a peer dependency
// and is not installed in this workspace, so the SDK type-checks against this declaration;
// apps compile against their own react-native types, which are a superset.
declare module "react-native" {
  export const AppState: {
    addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
  };
  export const Platform: { OS: string; Version: string | number };
}
