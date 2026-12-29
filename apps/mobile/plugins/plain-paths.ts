import { withPodfile, type ConfigPlugin } from 'expo/config-plugins';

const AFTER = /react_native_post_install\([\s\S]*?\n {4}\)\n/;

const LINES = `
    # Some pods write where their sources lie into the app. Nobody has to know on which Mac it was built.
    plain = "'-fmacro-prefix-map=#{File.expand_path('../../..', __dir__)}=.'"
    installer.pods_project.targets.flat_map(&:build_configurations).each do |configuration|
      %w[OTHER_CFLAGS OTHER_CPLUSPLUSFLAGS].each do |name|
        flags = configuration.build_settings[name] || '$(inherited)'
        configuration.build_settings[name] = flags.is_a?(Array) ? flags + [plain] : "#{flags} #{plain}"
      end
    end
`;

export const withPlainPaths: ConfigPlugin = (config) =>
  withPodfile(config, (podfile) => {
    const { contents } = podfile.modResults;
    if (!AFTER.test(contents)) throw new Error('plain-paths: the Podfile looks different now');
    // Prebuild runs again over a Podfile it has made before.
    if (!contents.includes(LINES))
      podfile.modResults.contents = contents.replace(AFTER, (call) => call + LINES);
    return podfile;
  });
