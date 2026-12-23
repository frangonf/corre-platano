import { dag, Directory } from "@dagger.io/core";
import { func, object } from "@dagger.io/module";

type CheckStep = {
  name: string;
  command: string[];
};

const FRONTEND_CHECKS: readonly CheckStep[] = [
  { name: "audit", command: ["pnpm", "audit", "-r"] },
  { name: "format", command: ["pnpm", "format:check"] },
  { name: "lint", command: ["pnpm", "lint"] },
  { name: "typecheck", command: ["pnpm", "typecheck"] },
  { name: "test", command: ["pnpm", "test:web"] },
  { name: "tooling-test", command: ["pnpm", "test:tooling"] },
  {
    name: "fixture-test",
    command: [
      "python3",
      "-B",
      "-m",
      "unittest",
      "discover",
      "-s",
      "src-tauri/tests/fixtures",
      "-p",
      "test_generate_synthetic_fit.py",
    ],
  },
  { name: "build", command: ["pnpm", "build:web"] },
];

const RUST_CHECKS: readonly CheckStep[] = [
  {
    name: "format",
    command: [
      "cargo",
      "fmt",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--all",
      "--",
      "--check",
    ],
  },
  {
    name: "clippy",
    command: [
      "cargo",
      "clippy",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--all-targets",
      "--locked",
      "--",
      "-D",
      "warnings",
    ],
  },
  {
    name: "test",
    command: [
      "cargo",
      "test",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--locked",
    ],
  },
  {
    name: "build",
    command: [
      "cargo",
      "build",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--bin",
      "corre-platano",
      "--locked",
    ],
  },
];

@object()
export class Ci {
  private frontendBase(source: Directory) {
    const pnpmStore = dag.cacheVolume("corre-platano-pnpm-store");
    const miseData = dag.cacheVolume("corre-platano-mise-data");
    const miseInstaller = dag.http(
      "https://github.com/jdx/mise/releases/download/v2026.12.15/install.sh",
    );

    return dag
      .container()
      .from(
        "node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214",
      )
      .withEnvVariable("DEBIAN_FRONTEND", "noninteractive")
      .withExec(["apt-get", "update", "-qq"])
      .withExec([
        "apt-get",
        "install",
        "-y",
        "-qq",
        "--no-install-recommends",
        "ca-certificates",
        "curl",
        "python3",
      ])
      .withEnvVariable("MISE_VERSION", "2026.12.15")
      .withEnvVariable("MISE_INSTALL_FROM_GITHUB", "1")
      .withEnvVariable("MISE_INSTALL_HELP", "0")
      .withEnvVariable("MISE_INSTALL_MUSL", "1")
      .withEnvVariable("MISE_INSTALL_PATH", "/usr/local/bin/mise")
      .withEnvVariable("MISE_DATA_DIR", "/mise")
      .withEnvVariable("MISE_CACHE_DIR", "/mise/cache")
      .withEnvVariable(
        "PATH",
        "/mise/shims:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      )
      .withWorkdir("/app")
      .withMountedCache("/mise", miseData)
      .withMountedCache("/pnpm-store", pnpmStore)
      .withFile("/tmp/install-mise.sh", miseInstaller)
      .withExec(["/bin/sh", "/tmp/install-mise.sh"])
      .withFile("/app/mise.toml", source.file("mise.toml"))
      .withFile("/app/mise.lock", source.file("mise.lock"))
      .withFile("/app/package.json", source.file("package.json"))
      .withFile("/app/pnpm-lock.yaml", source.file("pnpm-lock.yaml"))
      .withFile("/app/pnpm-workspace.yaml", source.file("pnpm-workspace.yaml"))
      .withExec(["mise", "trust", "/app/mise.toml"])
      .withExec(["mise", "install", "--locked", "pnpm"])
      .withExec(["pnpm", "config", "set", "store-dir", "/pnpm-store"])
      .withExec(["pnpm", "install", "--frozen-lockfile", "--prefer-offline"])
      .withDirectory("/app", source, {
        exclude: [
          ".git",
          ".mise",
          "ci/node_modules",
          "ci/clients",
          "ci/entrypoint",
          "dist",
          "node_modules",
          "specs/media",
          "src-tauri/target",
          "target",
        ],
      });
  }

  private rustBase(source: Directory) {
    const cargoGit = dag.cacheVolume("corre-platano-cargo-git");
    const cargoRegistry = dag.cacheVolume("corre-platano-cargo-registry");
    const cargoTarget = dag.cacheVolume("corre-platano-cargo-target");

    return dag
      .container()
      .from(
        "rust:1.100.1-bookworm@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d",
      )
      .withEnvVariable("DEBIAN_FRONTEND", "noninteractive")
      .withEnvVariable("CARGO_INCREMENTAL", "0")
      .withExec(["apt-get", "update", "-qq"])
      .withExec([
        "apt-get",
        "install",
        "-y",
        "-qq",
        "--no-install-recommends",
        "libayatana-appindicator3-dev",
        "libgtk-3-dev",
        "librsvg2-dev",
        "libssl-dev",
        "libwebkit2gtk-4.1-dev",
        "patchelf",
        "pkg-config",
      ])
      .withExec(["rustup", "component", "add", "clippy", "rustfmt"])
      .withWorkdir("/app")
      .withMountedCache("/usr/local/cargo/git", cargoGit)
      .withMountedCache("/usr/local/cargo/registry", cargoRegistry)
      .withMountedCache("/app/src-tauri/target", cargoTarget)
      .withDirectory("/app", source, {
        exclude: [
          ".git",
          ".mise",
          "ci/node_modules",
          "ci/clients",
          "ci/entrypoint",
          "dist",
          "node_modules",
          "specs/media",
          "src-tauri/target",
          "target",
        ],
      });
  }

  private async execute(
    container: ReturnType<Ci["frontendBase"]>,
    steps: readonly CheckStep[],
  ) {
    let current = container;
    const completed: string[] = [];

    for (const step of steps) {
      current = current.withExec(step.command);
      await current.sync();
      completed.push(step.name);
    }

    return completed.join(", ");
  }

  @func()
  async frontend(source: Directory): Promise<string> {
    return this.execute(this.frontendBase(source), FRONTEND_CHECKS);
  }

  @func()
  async rust(source: Directory): Promise<string> {
    return this.execute(this.rustBase(source), RUST_CHECKS);
  }

  @func()
  async check(source: Directory): Promise<string> {
    const [frontend, rust] = await Promise.all([
      this.frontend(source),
      this.rust(source),
    ]);
    return `frontend: ${frontend}\nrust: ${rust}`;
  }
}
