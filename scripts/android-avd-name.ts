import { resolveAndroidAvdName } from "./android-tooling.ts";

process.stdout.write(
  resolveAndroidAvdName(process.env.CORRE_PLATANO_ANDROID_AVD),
);
