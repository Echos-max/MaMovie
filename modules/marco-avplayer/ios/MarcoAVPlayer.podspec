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
  s.frameworks = 'AVFoundation', 'AVKit', 'CoreMedia', 'CoreVideo', 'QuartzCore'
  if File.exist?(File.join(__dir__, 'vendor/mpv/include/client.h'))
    s.vendored_frameworks = 'vendor/mpv/*.xcframework'
    s.resources = 'vendor/mpv/marco-media-ca.crt'
    s.preserve_paths = 'vendor/mpv/include/*.h'
  end
end
