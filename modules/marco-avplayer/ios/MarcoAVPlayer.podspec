Pod::Spec.new do |s|
  s.name           = 'MarcoAVPlayer'
  s.version        = '1.0.0'
  s.summary        = 'Native iOS AVPlayer module for Marco'
  s.description    = 'Native iOS AVPlayer view and playback controls'
  s.author         = 'Marco'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.license        = { :type => 'MIT' }

  s.platform       = :ios, '16.4'
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }

  s.source_files = '*.{h,m,mm,swift,hpp,cpp}'
  s.public_header_files = 'MarcoMPVPlayback.h'
  s.frameworks = 'AVFoundation', 'AVKit', 'CoreMedia', 'CoreVideo', 'QuartzCore', 'WebKit'
  s.resource_bundles = { 'MarcoCatPawHost' => 'CatPawHost/*' }
  frameworks = []
  resources = []
  if File.exist?(File.join(__dir__, 'vendor/mpv/include/client.h'))
    frameworks << 'vendor/mpv/*.xcframework'
    resources << 'vendor/mpv/marco-media-ca.crt'
    s.preserve_paths = 'vendor/mpv/include/*.h'
  end
  if File.exist?(File.join(__dir__, 'vendor/node/NodeMobile.xcframework/Info.plist'))
    frameworks << 'vendor/node/NodeMobile.xcframework'
    s.resource_bundles = { 'MarcoCatPawHost' => ['CatPawHost/*', 'vendor/node/LICENSE.node'] }
  end
  if File.exist?(File.join(__dir__, 'vendor/aether/MarcoAether.xcframework/Info.plist'))
    frameworks << 'vendor/aether/*.xcframework'
    resources += ['vendor/aether/AetherEngine_AetherEngine.bundle', 'vendor/aether/AetherEngine-LICENSE.txt']
  end
  s.resources = resources unless resources.empty?
  s.vendored_frameworks = frameworks unless frameworks.empty?
end
