import { selectAndroidBuildTarget } from "./android-tooling.ts";

process.stdout.write(
  selectAndroidBuildTarget(
    process.env.CORRE_PLATANO_ANDROID_TARGET,
    process.argv[2],
  ),
);
