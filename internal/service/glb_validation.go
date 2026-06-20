package service

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
)

// MaxAssetSizeBytes is the maximum accepted upload size (100MB), per
// asset-pipeline.md and the task spec.
const MaxAssetSizeBytes = 100 * 1024 * 1024

// glbMagic is the little-endian uint32 encoding of the ASCII bytes
// 0x67 0x6C 0x54 0x46 ("glTF"), i.e. the first 4 bytes of any valid GLB
// binary container.
const glbMagic = 0x46546C67

// glbHeaderSize is the fixed 12-byte GLB header: magic (4) + version (4) +
// total length (4).
const glbHeaderSize = 12

// chunkHeaderSize is the 8-byte chunk header preceding every GLB chunk:
// chunk length (4) + chunk type (4).
const chunkHeaderSize = 8

// chunkTypeJSON is the GLB chunk type value for the mandatory first chunk
// (the GLTF JSON document).
const chunkTypeJSON = 0x4E4F534A // "JSON" little-endian

// blockedExtensions lists GLTF extensions that are never allowed because
// they can embed arbitrary executable-adjacent payloads. Per
// asset-pipeline.md.
var blockedExtensions = map[string]bool{
	"KHR_xmp_json_ld": true,
}

// ErrTooSmall is returned when the file is too small to contain a GLB
// header.
var ErrTooSmall = errors.New("file too small to be a valid GLB")

// ErrNotGLTF is returned when the magic bytes do not match "glTF".
var ErrNotGLTF = errors.New("file is not a valid GLB (bad magic bytes)")

// ErrTooLarge is returned when the file exceeds MaxAssetSizeBytes.
var ErrTooLarge = errors.New("file exceeds maximum size of 100MB")

// ErrMalformedGLB is returned when the GLB container structure (chunk
// headers, JSON chunk) cannot be parsed.
var ErrMalformedGLB = errors.New("malformed GLB container")

// ErrUnsupportedGLTFVersion is returned when the embedded glTF JSON's
// asset.version is not "2.0".
var ErrUnsupportedGLTFVersion = errors.New("unsupported glTF version, must be 2.0")

// ErrBlockedExtension is returned when the GLTF JSON declares a blocked
// extension.
var ErrBlockedExtension = errors.New("file uses a blocked GLTF extension")

// gltfAssetInfo mirrors the subset of the top-level glTF JSON document this
// validator needs to inspect.
type gltfAssetInfo struct {
	Asset struct {
		Version string `json:"version"`
	} `json:"asset"`
	ExtensionsUsed     []string `json:"extensionsUsed"`
	ExtensionsRequired []string `json:"extensionsRequired"`
}

// ValidateGLB enforces every rule in asset-pipeline.md's "Validation Rules"
// section: magic bytes, size limit, GLTF 2.0 compliance, and blocked
// extensions. It returns the first failure encountered.
func ValidateGLB(data []byte) error {
	if len(data) > MaxAssetSizeBytes {
		return ErrTooLarge
	}

	if len(data) < glbHeaderSize {
		return ErrTooSmall
	}

	if binary.LittleEndian.Uint32(data[0:4]) != glbMagic {
		return ErrNotGLTF
	}

	jsonChunk, err := extractJSONChunk(data)
	if err != nil {
		return err
	}

	var info gltfAssetInfo
	if err := json.Unmarshal(jsonChunk, &info); err != nil {
		return fmt.Errorf("%w: %v", ErrMalformedGLB, err)
	}

	if info.Asset.Version != "2.0" {
		return ErrUnsupportedGLTFVersion
	}

	for _, ext := range info.ExtensionsUsed {
		if blockedExtensions[ext] {
			return ErrBlockedExtension
		}
	}
	for _, ext := range info.ExtensionsRequired {
		if blockedExtensions[ext] {
			return ErrBlockedExtension
		}
	}

	return nil
}

// extractJSONChunk parses the GLB binary container header and the first
// chunk header, returning the raw bytes of the mandatory JSON chunk that
// follows the 12-byte GLB header. Per the GLB 2.0 spec, the JSON chunk is
// always first.
func extractJSONChunk(data []byte) ([]byte, error) {
	// data[0:4] magic already checked by caller.
	// data[4:8] version — not enforced beyond existing; GLB container
	// version is independent of the glTF JSON's asset.version field.
	totalLength := binary.LittleEndian.Uint32(data[8:12])
	if int(totalLength) > len(data) {
		return nil, fmt.Errorf("%w: declared length %d exceeds actual size %d", ErrMalformedGLB, totalLength, len(data))
	}

	if len(data) < glbHeaderSize+chunkHeaderSize {
		return nil, fmt.Errorf("%w: missing chunk header", ErrMalformedGLB)
	}

	chunkLength := binary.LittleEndian.Uint32(data[glbHeaderSize : glbHeaderSize+4])
	chunkType := binary.LittleEndian.Uint32(data[glbHeaderSize+4 : glbHeaderSize+8])

	if chunkType != chunkTypeJSON {
		return nil, fmt.Errorf("%w: first chunk is not JSON", ErrMalformedGLB)
	}

	chunkStart := glbHeaderSize + chunkHeaderSize
	chunkEnd := chunkStart + int(chunkLength)
	if chunkEnd > len(data) {
		return nil, fmt.Errorf("%w: JSON chunk length exceeds file size", ErrMalformedGLB)
	}

	return data[chunkStart:chunkEnd], nil
}
