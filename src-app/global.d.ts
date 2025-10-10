export {};

declare global {
  interface Window {
    bineye: {
      os?: {
        platform: string;
        arch: string;
      };
      backend?: {
        implementation: 'cpp';
      };
    };
  }
}
