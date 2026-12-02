Pod::Spec.new do |s|
  s.name           = 'StudioAudioRoute'
  s.version        = '1.0.0'
  s.summary        = 'Audio output observation for Sushifyyyy'
  s.description    = s.summary
  s.homepage       = 'https://github.com/kushalsaialeti/sushifyyy'
  s.license        = { :type => 'Proprietary' }
  s.author         = 'Sushifyyyy'
  s.source         = { :git => 'https://github.com/kushalsaialeti/sushifyyy.git' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
