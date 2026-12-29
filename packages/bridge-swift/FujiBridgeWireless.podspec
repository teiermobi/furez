# For the phone app, which takes this library in through CocoaPods. Everything else uses Package.swift.
Pod::Spec.new do |s|
  s.name = 'FujiBridgeWireless'
  s.version = '1.0.0'
  s.summary = 'Joins the Wi-Fi of the camera for FujiBridgeCore.'
  s.homepage = 'https://github.com/teiermobi/furez'
  s.license = 'GPL-2.0-or-later'
  s.author = 'FUREZ'
  s.source = { git: 'https://github.com/teiermobi/furez.git' }
  s.platforms = { ios: '16.4' }
  s.swift_version = '6.0'
  s.static_framework = true
  s.source_files = 'Sources/FujiBridgeWireless/**/*.swift'
  s.frameworks = 'Network', 'NetworkExtension'
  s.dependency 'FujiBridgeCore'
end
