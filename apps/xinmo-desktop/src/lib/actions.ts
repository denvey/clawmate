export type ActionRunner = (key: string, action: () => Promise<unknown>, success?: string) => Promise<boolean>;
