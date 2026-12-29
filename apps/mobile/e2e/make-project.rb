# Makes the small Xcode project that holds Tour.swift. Usage: ruby make-project.rb <folder>
require 'xcodeproj'

folder = ARGV.fetch(0)
project = Xcodeproj::Project.new(File.join(folder, 'Tour.xcodeproj'))
target = project.new_target(:ui_test_bundle, 'Tour', :ios, '16.4')
target.add_file_references([project.main_group.new_file(File.join(__dir__, 'Tour.swift'))])
target.build_configurations.each do |configuration|
  configuration.build_settings.merge!(
    'PRODUCT_BUNDLE_IDENTIFIER' => 'io.github.teiermobi.furez.tour',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'SWIFT_VERSION' => '5.0',
    'CODE_SIGNING_ALLOWED' => 'NO'
  )
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_test_target(target)
scheme.save_as(project.path, 'Tour')
