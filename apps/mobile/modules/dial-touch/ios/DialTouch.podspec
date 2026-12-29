Pod::Spec.new do |s|
  s.name = 'DialTouch'
  s.version = '1.0.0'
  s.summary = 'The detents of the dial, and the soft edges its names come out of.'
  s.homepage = 'https://github.com/teiermobi/furez'
  s.license = 'GPL-2.0-or-later'
  s.author = 'FUREZ'
  s.source = { git: 'https://github.com/teiermobi/furez.git' }
  s.platforms = { ios: '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
