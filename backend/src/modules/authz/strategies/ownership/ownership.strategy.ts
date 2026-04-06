export interface OwnershipStrategy {
    checkOwnership(userId: string, resourceId: string): Promise<boolean>;
}
