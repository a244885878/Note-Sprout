# 与 miniaudio 共用本机构建缓存。只编译基频分析，不在客户端运行时下载或执行代码。
set(world_dir "${CMAKE_CURRENT_SOURCE_DIR}/dist/world")
set(world_rev "c794856b537758a3d300757db2e5e31685a822c2")
function(world_file path digest)
  set(target "${world_dir}/${path}")
  if(EXISTS "${target}")
    file(SHA256 "${target}" actual)
    if(actual STREQUAL digest)
      return()
    endif()
  endif()
  file(DOWNLOAD "https://raw.githubusercontent.com/mmorise/World/${world_rev}/${path}"
    "${target}" EXPECTED_HASH SHA256=${digest} TLS_VERIFY ON TIMEOUT 90)
endfunction()

world_file(LICENSE.txt 6921ef0a65a931509b4055075fd847d7257c4094609075dd0615e8e997215f7e)
world_file(src/common.cpp ef4a982d103bfd4c0efe6f1e6fa1192809e07ac39289f29951f3d95f1af8ca51)
world_file(src/dio.cpp 38449de8a16c6ac6405b7289ed2e8adac9400885d53d181639ebd063366756da)
world_file(src/fft.cpp 7a580cc02a0b040bf39de9a841f18b527a711093309ef408c08271abed6eec62)
world_file(src/matlabfunctions.cpp 250d4cdc31b64cb3bda3a0c988d3853a09e66dd85f15f167161948d938662a4c)
world_file(src/harvest.cpp e9e80047a9d9ed3ff8521b966985c0b912ac09415565da1cc821319dc454975e)
world_file(src/world/common.h 7a761e7d92a3dff74141f73a0bb36ea7af543f314638e4d53be21dfd3d6924d1)
world_file(src/world/constantnumbers.h ed3d3aec8d0e019db68b3845198bb2c87eedd1cd26a694a830bd57f4d26ba323)
world_file(src/world/dio.h e5a433f4454250f9e3a9c60dc40de65caea0cb26ad4073b87c739773a22d1ddd)
world_file(src/world/fft.h ac321b81dea5e8118933ecc66d2d9cbfb7721da52892a64d8a4f2e18a65829d6)
world_file(src/world/macrodefinitions.h 6d5417f864a4a4d95b470e72e3cb0114e8c96ba33cc189341e83a9f345e664f0)
world_file(src/world/matlabfunctions.h 192a6be8cf749c147a7b5119b14ad50c5ddbddba9d6c810fbdf64f0dd7dc2af4)
world_file(src/world/harvest.h 1ab55206a28236b96e8bdd0f18ddd0ec45ad874217b876ab4a9a2699619e3de2)

add_library(sprout_world STATIC
  "${world_dir}/src/common.cpp"
  "${world_dir}/src/dio.cpp"
  "${world_dir}/src/fft.cpp"
  "${world_dir}/src/matlabfunctions.cpp"
  "${world_dir}/src/harvest.cpp")
target_include_directories(sprout_world PUBLIC "${world_dir}/src")
