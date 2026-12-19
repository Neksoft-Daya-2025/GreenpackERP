// Never infer remote durability from the mere presence of a local file.
import Foundation
let url = URL(fileURLWithPath:CommandLine.arguments[1])
do {
    let v = try url.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemIsUploadedKey,
        .ubiquitousItemUploadingErrorKey, .ubiquitousItemHasUnresolvedConflictsKey])
    if v.ubiquitousItemUploadingError != nil || v.ubiquitousItemHasUnresolvedConflicts == true {
        print("error")
    } else if v.isUbiquitousItem != true {
        print("unavailable")
    } else {
        print(v.ubiquitousItemIsUploaded == true ? "uploaded" : "pending")
    }
} catch {
    print("unavailable")
}
