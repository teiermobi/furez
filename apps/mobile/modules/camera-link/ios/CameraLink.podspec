Pod::Spec.new do |s|
  s.name = 'CameraLink'
  s.version = '1.0.0'
  s.summary = 'The camera over Bluetooth and Wi-Fi, and a private folder for its backups.'
  s.homepage = 'https://github.com/teiermobi/furez'
  s.license = 'GPL-2.0-or-later'
  s.author = 'FUREZ'
  s.source = { git: 'https://github.com/teiermobi/furez.git' }
  s.platforms = { ios: '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'FujiBridgeCore'
  s.dependency 'FujiBridgeBluetooth'
  s.dependency 'FujiBridgeWireless'
  s.frameworks = 'Photos', 'UserNotifications'
  s.source_files = '**/*.swift'
end
