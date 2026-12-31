/** The part of `node:sqlite` that the plan lock uses. The Node 20 types do not declare the module. */
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    close(): void;
  }
}
